// High-level, hermetic smoke tests for the whole extension. Keep this file minimal:
// one test per user-visible flow or invariant, no network, no browser.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildAgentTools, executeRouted } from "../extension/tools.ts";
import { sendPrompt } from "../extension/providers.ts";
import { modelFetch } from "../extension/model-fetch.ts";
import { closeOptionsPages, summarizeSettings, toggleOptionsPage } from "../extension/settings-summary.ts";
import { parseHTML } from "linkedom";
import { confirmDialog } from "../extension/darshan_kgraph/options/confirm-dialog.ts";
import { createCopyButton } from "../extension/copy-reply.ts";
import { createSaveGate, nothingToTest } from "../extension/save-gate.ts";
import { createChatTranscript, executeChatHistoryTool, CHAT_HISTORY_TOOL } from "../extension/chat-history.ts";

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
    const requests = [];
    globalThis.fetch = async (url, init) => {
      requests.push({ url: String(url), init });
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
    // The key goes in a header only, redirects are not followed, no cookies, and a timeout signal is attached.
    for (const { url, init } of requests) {
      assert.ok(!/[?&]key=/.test(url));
      assert.equal(init.headers["x-goog-api-key"], "k");
      assert.equal(init.redirect, "manual");
      assert.equal(init.credentials, "omit");
      assert.ok(init.signal instanceof AbortSignal);
    }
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
    // A redirect is refused with a clear message, and a stalled request fails after the timeout.
    const redirectFetch = async () => new Response(null, { status: 307, headers: { location: "https://elsewhere.example/v1" } });
    await assert.rejects(modelFetch("https://api.openai.com/v1/chat/completions", {}, { fetchImpl: redirectFetch }), /redirected the request/);
    const stalledFetch = (_url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
    const keepAlive = setTimeout(() => {}, 1000); // Node does not keep the process alive for AbortSignal.timeout
    await assert.rejects(modelFetch("https://api.openai.com/v1/chat/completions", {}, { fetchImpl: stalledFetch, timeoutMs: 20 }), /did not answer within/);
    clearTimeout(keepAlive);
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

// 6. Chat: copy a reply, model Save opens only after a passed test, and a new provider reads the earlier turns.
{
  const read = (path) => readFileSync(join(ROOT, path), "utf8");
  const { document } = parseHTML("<!doctype html><button id='s'>Save</button>");
  const copied = [];
  const btn = createCopyButton(document, "**Answer** with `code`", async (t) => void copied.push(t));
  btn.dispatchEvent(new document.defaultView.Event("click"));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(copied, ["**Answer** with `code`"], "the reply text is copied as written");
  assert.equal(btn.getAttribute("aria-label"), "Copied");
  const broken = createCopyButton(document, "x", async () => { throw new Error("denied"); });
  broken.dispatchEvent(new document.defaultView.Event("click"));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(broken.getAttribute("aria-label"), "Copy failed");
  const sidebarSrc = read("extension/sidebar.ts");
  assert.match(sidebarSrc, /createCopyButton\(document, textContent\)/, "every assistant reply gets a copy button");

  const save = document.getElementById("s");
  const gate = createSaveGate(save);
  assert.equal(save.disabled, true, "Save starts closed");
  gate.open();
  assert.equal(save.disabled, false, "a passed test opens it");
  gate.close();
  assert.equal(save.disabled, true, "an edit or a save closes it");
  assert.equal(nothingToTest({ webSearchEnabled: false, webSearchProvider: "tavily", decisionProvider: "none" }, 1) !== null, true, "web search off counts as tested");
  assert.equal(nothingToTest({ webSearchEnabled: true, webSearchProvider: "tavily", decisionProvider: "none" }, 2) !== null, true, "no decision model counts as tested");
  assert.equal(nothingToTest({ webSearchEnabled: true, webSearchProvider: "tavily", decisionProvider: "none" }, 0), null, "the language model is always tested");
  const optionsSrc = read("extension/options.ts");
  assert.match(read("extension/options.html"), /<button type="submit" id="saveSettingsBtn" disabled>/);
  assert.equal((optionsSrc.match(/saveGate\.open\(\)/g) || []).length, 4, "opened only by a passed test (language model, web, decision, nothing to test)");
  assert.match(optionsSrc, /await saveSettings\(patch\);\r?\n  saveGate\.close\(\);/, "closed again after a save");

  const transcript = createChatTranscript();
  const tools = (earlier) => buildAgentTools({ hasEarlierChat: earlier }).map((t) => t.name);
  assert.ok(!tools(false).includes(CHAT_HISTORY_TOOL), "not offered while the model has the whole chat");
  transcript.add({ user: "What is RAG?", assistant: "Retrieval-augmented generation.", provider: "gemini", model: "gemini-x" });
  transcript.add({ user: "And its risks?", assistant: "Stale sources.", provider: "gemini", model: "gemini-x" });
  assert.equal(transcript.unseen().length, 0);
  transcript.markProviderChange();
  transcript.add({ user: "Now in OpenAI", assistant: "Hi", provider: "openai", model: "o" });
  assert.equal(transcript.unseen().length, 2, "the turns before the change are the ones the new provider missed");
  assert.ok(tools(true).includes(CHAT_HISTORY_TOOL));
  const out = await executeRouted({ name: CHAT_HISTORY_TOOL, args: { last: 1 }, frameId: null, settings: {}, runPage: async () => { throw new Error("not a page tool"); }, runHistory: (a) => executeChatHistoryTool(a, transcript) });
  assert.deepEqual([out.totalEarlierTurns, out.omitted, out.turns.map((t) => [t.turn, t.user, t.model])], [2, 1, [[2, "And its risks?", "gemini gemini-x"]]], "newest earlier turns first to be kept, returned oldest first");
  transcript.reset();
  assert.equal(transcript.unseen().length, 0, "cleared with the chat");
  assert.match(sidebarSrc, /transcript\.markProviderChange\(\)/);
  console.log("  PASS: copy reply, Save after a passed Test Connection, and the chat history tool after a provider change.");
}

// 7. Options page confirmations: one themed <dialog>, never the browser's window.confirm.
{
  const make = (withDialog) => {
    const { document, window } = parseHTML("<html><body></body></html>");
    const asked = [];
    window.confirm = (text) => { asked.push(text); return true; };
    if (withDialog) {
      const create = document.createElement.bind(document);
      document.createElement = (tag) => {
        const node = create(tag);
        if (tag === "dialog") {
          node.showModal = () => { node.open = true; };
          node.close = (value) => { if (value !== undefined) node.returnValue = value; node.open = false; node.dispatchEvent(new window.Event("close")); };
        }
        return node;
      };
    }
    return { document, window, asked };
  };
  const press = (document, label) => [...document.querySelectorAll("dialog button")].find((b) => b.textContent === label).click();

  const a = make(true);
  const yes = confirmDialog({ title: "Delete this session?", message: "First <b>paragraph</b>.\n\nSecond.", confirmLabel: "Delete session", danger: true }, a.document);
  const box = a.document.querySelector("dialog.kg-confirm");
  assert.equal(box.querySelectorAll("p").length, 2, "blank lines start a new paragraph");
  assert.equal(box.querySelector("b"), null, "the message is text, never HTML");
  assert.ok(box.querySelector("button.kg-confirm-danger"), "a deletion has a red confirm button");
  press(a.document, "Delete session");
  assert.equal(await yes, true);
  assert.equal(a.document.querySelector("dialog"), null, "the box is removed after the answer");

  for (const close of [(d) => press(d, "Cancel"), (d) => d.querySelector("dialog").close(), (d) => d.querySelector("dialog").click()]) {
    const b = make(true);
    const answer = confirmDialog({ title: "t", message: "m" }, b.document);
    close(b.document);
    assert.equal(await answer, false, "Cancel, Escape and a click outside all answer no");
  }

  const c = make(false);
  assert.equal(await confirmDialog({ title: "t", message: "Old way" }, c.document), true);
  assert.deepEqual(c.asked, ["Old way"], "without <dialog> support the browser box is used");

  for (const file of ["extension/options.ts", ...readdirSync(join(ROOT, "extension/darshan_kgraph/options")).map((f) => `extension/darshan_kgraph/options/${f}`)]) {
    if (file.endsWith("confirm-dialog.ts")) continue;
    assert.ok(!/window\.confirm\(|[^.\w]confirm\(/.test(readFileSync(join(ROOT, file), "utf8")), `${file} uses the themed dialog`);
  }
  console.log("  PASS: options confirmations use one themed dialog (Cancel, Escape and outside click answer no).");
}

console.log("\nALL SMOKE TESTS PASSED (7/7)!");
