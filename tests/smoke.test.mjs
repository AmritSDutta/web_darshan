// High-level, hermetic smoke tests for the whole extension. Keep this file minimal:
// one test per user-visible flow or invariant, no network, no browser.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildAgentTools, executeRouted } from "../extension/tools.ts";
import { sendPrompt } from "../extension/providers.ts";
import { closeOptionsPages, summarizeSettings, toggleOptionsPage } from "../extension/settings-summary.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
console.log("Running smoke test suite...\n");

// 1. Manifest: MV3 entry points exist, host access is HTTPS + loopback only, activeTab is declared.
{
  const manifest = JSON.parse(readFileSync(join(ROOT, "extension/manifest.json"), "utf8"));
  const hosts = ["https://*/*", "http://localhost/*", "http://127.0.0.1/*", "http://[::1]/*"];
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.host_permissions, hosts);
  for (const script of manifest.content_scripts) assert.deepEqual(script.matches, hosts);
  assert.ok(manifest.permissions.includes("activeTab"));
  assert.ok(!JSON.stringify(manifest).includes("<all_urls>"));
  for (const file of [manifest.background.service_worker, ...manifest.content_scripts.flatMap((s) => s.js)]) {
    assert.ok(existsSync(join(ROOT, "extension", file)), `${file} must be built`);
  }
  console.log("  PASS: manifest entry points, host permissions and activeTab.");
}

// 2. Gemini chat turn: schemas are sanitized, a tool call is executed, the final text comes back.
{
  const original = globalThis.fetch;
  try {
    const bodies = [];
    globalThis.fetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      const parts = bodies.length === 1
        ? [{ functionCall: { name: "_0_lookup", args: { q: "x" } } }]
        : [{ text: "Final answer" }];
      return new Response(JSON.stringify({ candidates: [{ content: { parts } }] }), { status: 200 });
    };
    const pageTool = {
      name: "lookup", frameId: 0, origin: "https://site.test", description: "Look up",
      inputSchema: { $schema: "http://json-schema.org/draft-07/schema#", type: "object", additionalProperties: false, properties: { q: { type: "string" } } },
    };
    const executed = [];
    const reply = await sendPrompt({
      settings: { provider: "gemini", geminiApiKey: "k", geminiModel: "gemini-3.8-flash" },
      message: "find x",
      history: [],
      tools: buildAgentTools({ pageTools: [pageTool], settings: {}, canReadPage: false }),
      executeTool: async (name, args, frameId) => { executed.push([name, args, frameId]); return { ok: true }; },
      log: () => {},
    });
    assert.equal(reply.text, "Final answer");
    assert.deepEqual(executed, [["lookup", { q: "x" }, 0]]);
    assert.ok(!/additionalProperties|\$schema/.test(JSON.stringify(bodies[0].tools)));
    console.log("  PASS: Gemini turn sanitizes schemas and runs the tool loop.");
  } finally {
    globalThis.fetch = original;
  }
}

// 3. OpenAI-compatible chat turn: base URL guard, tool call, final text.
{
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      const message = calls === 1
        ? { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "builtin_calculate", arguments: "{\"expression\":\"2+2\"}" } }] }
        : { content: "4" };
      return new Response(JSON.stringify({ choices: [{ message }] }), { status: 200 });
    };
    const tools = buildAgentTools({ settings: {}, canReadPage: false }).filter((t) => t.name === "builtin_calculate");
    assert.equal(tools.length, 1);
    const run = (baseUrl) => sendPrompt({
      settings: { provider: "openai", openaiApiKey: "k", openaiBaseUrl: baseUrl, openaiModel: "gpt-6-luna" },
      message: "2+2?",
      history: [],
      tools,
      executeTool: (name, args) => executeRouted({ name, args, frameId: null, settings: {}, runPage: async () => ({}) }),
      log: () => {},
    });
    await assert.rejects(run("http://insecure.example.com/v1"), /https/);
    assert.equal((await run("https://api.openai.com/v1")).text, "4");
    console.log("  PASS: OpenAI turn enforces secure base URLs and runs built-in tools.");
  } finally {
    globalThis.fetch = original;
  }
}

// 4. Side panel summary and the options-page toggle.
{
  const { short, lines } = summarizeSettings({
    provider: "gemini", geminiModel: "gemini-3.8-flash",
    webSearchEnabled: true, webSearchProvider: "tavily", maxWebResults: 5,
    decisionProvider: "none",
  });
  assert.deepEqual(lines, ["LM: Gemini -> gemini-3.8-flash", "Web: Tavily -> 5 results", "Decide: off"]);
  assert.equal(short, "LM: Gemini -> gemini…");
  assert.equal(summarizeSettings({ provider: "openai", openaiModel: "m", decisionProvider: "jev", jevDecisionModel: "jev-1.14" }).lines[2], "Decide: Jev -> jev-1.14");

  const log = [];
  let contexts = [];
  const env = {
    runtime: {
      getURL: (path) => `chrome-extension://id/${path}`,
      getContexts: async (filter) => { assert.deepEqual(filter.documentUrls, ["chrome-extension://id/options.html"]); return contexts; },
      openOptionsPage: async () => log.push("open"),
    },
    tabs: { remove: async (id) => log.push(`close:${id}`) },
  };
  assert.equal(await toggleOptionsPage(env), "opened");
  contexts = [{ tabId: 7 }];
  assert.equal(await toggleOptionsPage(env), "closed");
  assert.deepEqual(log, ["open", "close:7"]);
  assert.equal(await closeOptionsPages(env), 1);
  contexts = [];
  assert.equal(await closeOptionsPages(env), 0);
  console.log("  PASS: settings summary text and options-page toggle.");
}

// 5. Legal documents: every host the extension contacts is disclosed, the pages link to each
// other, and the license and notices carry the contact, governing law and bundled packages.
{
  const read = (path) => readFileSync(join(ROOT, path), "utf8");
  const privacy = read("extension/privacy.html");
  const terms = read("extension/terms.html");
  const hosts = [
    "generativelanguage.googleapis.com", "api.openai.com", "api.tavily.com", "api.firecrawl.dev",
    "api.search.tinyfish.ai", "api.fetch.tinyfish.ai", "api.typesafe.ai", "api.mathjs.org",
    "api.dictionaryapi.dev", "fonts.googleapis.com", "fonts.gstatic.com",
  ];
  for (const host of hosts) assert.ok(privacy.includes(host), `privacy.html must disclose ${host}`);
  const privacyMd = read("PRIVACY.md");
  const termsMd = read("TERMS.md");
  for (const host of hosts) assert.ok(privacyMd.includes(host), `PRIVACY.md must disclose ${host}`);
  for (const [md, html] of [[privacyMd, privacy], [termsMd, terms]]) {
    const date = html.match(/Effective: ([A-Za-z]+ \d+, \d{4})/)?.[1];
    assert.ok(date && md.includes(date), "public .md copy must carry the same effective date as the .html page");
  }
  const manifest = JSON.parse(read("extension/manifest.json"));
  for (const permission of manifest.permissions) {
    assert.ok(privacy.includes(`<code>${permission}</code>`), `privacy.html must explain ${permission}`);
  }
  assert.ok(terms.includes('href="privacy.html"') && privacy.includes('href="terms.html"'));
  const issues = "https://github.com/AmritSDutta/webmcp_darshan/issues";
  for (const page of [privacy, terms, read("LICENSE")]) assert.ok(page.includes(issues));
  for (const page of [terms, read("LICENSE")]) assert.ok(/laws of India/.test(page) && /Kolkata/.test(page));
  assert.ok(read("THIRD_PARTY_NOTICES.md").includes("## markdown-it "));
  assert.ok(!/PRIVACY_AND_TERMS/.test(terms + privacy + read("LICENSE") + read("README.md")));
  console.log("  PASS: legal pages disclose every host and permission, and link to each other.");
}

console.log("\nALL SMOKE TESTS PASSED (5/5)!");
