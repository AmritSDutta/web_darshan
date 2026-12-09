import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildAgentTools, routeTool, executeRouted } from "../extension/tools.ts";
import { toGeminiDeclarations, toOpenAITools } from "../extension/schema.ts";
import { extractPage, pageReadResult, createPageBudget, PAGE_READ_CHUNK } from "../extension/page-read.ts";
import { activeWebIntegration, executeWebTool, resetWebToolBudget } from "../extension/web/registry.ts";
import { createEgressGuard, hostsInText } from "../extension/web/egress-guard.ts";
import { decide, executeDecisionTool, resetDecisionToolBudget } from "../extension/decision/index.ts";
import { executeDictionaryTool, resetDictionaryToolBudget } from "../extension/dictionary/index.ts";
import { executeMathTool, resetMathToolBudget } from "../extension/math/index.ts";
import { renderMarkdown, isSafeLink, MAX_DEPTH } from "../extension/markdown.ts";
import { testProviderConnection } from "../extension/connection-tester.ts";
import { sendPrompt } from "../extension/providers.ts";
import { createPageBanner } from "../extension/page-banner.ts";
import { createPauseStore, mountPauseButton, renderPausedNotice } from "../extension/pause.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

console.log("Running Feature Test Suite...\n");

// 1. Version & Manifest
{
  const manifest = JSON.parse(readFileSync(join(ROOT, "extension/manifest.json"), "utf8"));
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  // Versions change every release, so assert that they agree rather than a fixed number.
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.version, manifest.version);
  assert.equal(manifest.background.service_worker, "dist/background.js");
  console.log("  PASS: manifest and package versions agree, and dist/ entrypoints are verified.");
}

// 2. Unified Tool Routing & Schema Naming
{
  const pageTools = [{ name: "append_note", frameId: 0, description: "Add note", inputSchema: { type: "object", properties: {} } }];
  const settings = { webSearchEnabled: true, webSearchProvider: "tavily", decisionProvider: "jev", jevApiKey: "k", decisionAsTool: true };
  const tools = buildAgentTools({ pageTools, settings, canReadPage: true });
  const names = tools.map((t) => t.name);
  assert.ok(names.includes("append_note"));
  assert.ok(names.includes("builtin_read_page"));
  assert.ok(names.includes("builtin_tavily_search"));
  assert.ok(names.includes("builtin_decide"));

  const geminiNames = toGeminiDeclarations(tools).map((t) => t.name);
  const openaiNames = toOpenAITools(tools).map((t) => t.function.name);
  assert.ok(geminiNames.includes("_0_append_note"));
  assert.ok(geminiNames.includes("builtin_read_page"));
  assert.ok(openaiNames.includes("builtin_tavily_search"));

  assert.equal(routeTool("append_note", 0), "page");
  assert.equal(routeTool("builtin_read_page", null), "read");
  assert.equal(routeTool("builtin_tavily_search", null), "web");
  assert.equal(routeTool("builtin_decide", null), "decision");

  let called = "";
  await executeRouted({ name: "builtin_read_page", args: {}, frameId: null, settings, runRead: async () => { called = "read"; return {}; }, runPage: async () => {} });
  assert.equal(called, "read");
  console.log("  PASS: Tool building, schema naming, and routing verified.");
}

// 3. Page Reading & Pagination
{
  const fakeDoc = {
    title: "Test Page",
    querySelector: (sel) => (sel === 'meta[name="description"]' ? { getAttribute: () => "Desc" } : {
      nodeType: 1, tagName: "MAIN",
      hasAttribute: () => false,
      childNodes: [
        { nodeType: 1, tagName: "H1", hasAttribute: () => false, childNodes: [{ nodeType: 3, nodeValue: "Hello" }] },
        { nodeType: 1, tagName: "P", hasAttribute: () => false, childNodes: [{ nodeType: 3, nodeValue: "World" }] },
      ],
    }),
  };
  const snap = extractPage({ includeSelection: true }, { document: fakeDoc, window: { location: { href: "https://example.com" }, getSelection: () => "Sel" } });
  assert.equal(snap.title, "Test Page");
  assert.deepEqual(snap.headings, ["Hello"]);
  assert.equal(snap.selection, "Sel");
  assert.ok(snap.text.includes("Hello"));

  const longSnap = { title: "T", url: "https://a.test", text: "a".repeat(PAGE_READ_CHUNK + 10), wordCount: 1 };
  const p1 = pageReadResult(longSnap, 0);
  assert.equal(p1.text.length, PAGE_READ_CHUNK);
  assert.equal(p1.next_offset, PAGE_READ_CHUNK);
  const p2 = pageReadResult(longSnap, p1.next_offset);
  assert.equal(p2.text.length, 10);
  assert.equal(p2.next_offset, null);

  const budget = createPageBudget({ maxReads: 1, maxToolCalls: 1 });
  budget.useRead();
  assert.throws(() => budget.useRead(), /budget exceeded/);
  console.log("  PASS: extractPage, chunked pagination, and page budget verified.");
}

// 4. Web Search Registry & Egress Guard
{
  const origFetch = globalThis.fetch;
  try {
    let seenHeaders = null;
    globalThis.fetch = async (_url, init) => {
      seenHeaders = init.headers;
      return new Response(JSON.stringify({ results: [{ title: "R1", url: "https://example.com", content: "Snippet", score: 0.9 }] }), { status: 200 });
    };
    resetWebToolBudget();
    const settings = { webSearchEnabled: true, webSearchProvider: "tavily", tavilyApiKey: "" };
    assert.equal(activeWebIntegration(settings).id, "tavily");
    const res = await executeWebTool("builtin_tavily_search", { query: "test" }, settings);
    assert.equal(seenHeaders["X-Tavily-Access-Mode"], "keyless");
    assert.equal(res.results.length, 1);

    const hosts = hostsInText("check docs.example.org and https://other.test/a");
    assert.ok(hosts.has("docs.example.org"));
    assert.ok(hosts.has("other.test"));

    let prompted = 0;
    const guard = createEgressGuard({
      allowedHosts: ["tab.test", ...hosts],
      requestApproval: async () => { prompted += 1; return "deny"; },
    });
    let ran = false;
    await guard.run("builtin_firecrawl_scrape", { url: "https://tab.test/p" }, async () => { ran = true; });
    assert.equal(ran, true);
    assert.equal(prompted, 0);
    await assert.rejects(
      () => guard.run("builtin_firecrawl_scrape", { url: "https://evil.test/x" }, async () => {}),
      /did not allow/,
    );
    assert.equal(prompted, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
  console.log("  PASS: Web search registry (keyless Tavily) and egress guard verified.");
}

// 5. Decision Models (Jev & OpenAI fallback)
{
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ answers: { decision: { noul: 0.91, confidence: 0.95 } } }), { status: 200 });
    resetDecisionToolBudget();
    const settings = { decisionProvider: "jev", jevApiKey: "ts_key", jevDecisionModel: "jev-1.14", decisionAsTool: true };
    const out = await decide({ settings, state: "Clear sky", question: { type: "yes_no", instructions: "Blue?" } });
    assert.equal(out.value, true);
    assert.equal(out.provider, "jev");

    const toolOut = await executeDecisionTool("builtin_decide", { state: "Clear sky", question: { type: "yes_no" } }, settings);
    assert.equal(toolOut.value, true);
  } finally {
    globalThis.fetch = origFetch;
  }
  console.log("  PASS: Decision models and builtin_decide verified.");
}

// 6. Safe Markdown Rendering
{
  function makeNode(tag) {
    return {
      tag,
      className: "",
      attributes: {},
      children: [],
      _text: "",
      set textContent(v) { this._text = String(v); },
      get textContent() { return this._text + this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); },
      setAttribute(k, v) { this.attributes[k] = v; },
      append(...items) { this.children.push(...items); },
    };
  }
  const fakeDoc = { createElement: (tag) => makeNode(tag) };

  assert.equal(isSafeLink("https://example.com"), true);
  assert.equal(isSafeLink("javascript:alert(1)"), false);

  const root = renderMarkdown(fakeDoc, "**Hi** <script>alert(1)</script> [bad](javascript:alert(1)) [ok](https://example.com)");
  const links = [];
  const walk = (n) => {
    if (typeof n === "string") return;
    if (n.tag === "a") links.push(n);
    assert.notEqual(n.tag, "script");
    n.children.forEach(walk);
  };
  walk(root);
  assert.equal(links.length, 1);
  assert.equal(links[0].attributes.href, "https://example.com");
  assert.equal(links[0].attributes.rel, "noopener noreferrer");

  assert.throws(() => renderMarkdown(fakeDoc, "> ".repeat(MAX_DEPTH + 5) + "deep"), /nested too deeply/);
  console.log("  PASS: Safe markdown-it AST rendering verified.");
}

// 7. Dictionary & Math Tools + Tabbed Options UI
{
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes("dictionaryapi.dev")) {
        return new Response(JSON.stringify([{ word: "neev", phonetic: "/niːv/", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "foundation" }] }] }]), { status: 200 });
      }
      return new Response(JSON.stringify({ result: ["4", "2 inch"] }), { status: 200 });
    };
    resetDictionaryToolBudget();
    resetMathToolBudget();

    const tools = buildAgentTools({ pageTools: [], settings: {}, canReadPage: false });
    const names = tools.map((t) => t.name);
    assert.ok(names.includes("builtin_define_word"));
    assert.ok(names.includes("builtin_calculate"));
    assert.equal(routeTool("builtin_define_word", null), "dictionary");
    assert.equal(routeTool("builtin_calculate", null), "math");

    const dictRes = await executeDictionaryTool("builtin_define_word", { word: "neev" }, {});
    assert.equal(dictRes.word, "neev");
    assert.equal(dictRes.meanings[0].definitions[0].definition, "foundation");

    const mathRes = await executeMathTool("builtin_calculate", { expressions: ["2+2", "5.08 cm in inch"] });
    assert.equal(mathRes.results[0].result, "4");
    assert.equal(mathRes.results[1].result, "2 inch");
  } finally {
    globalThis.fetch = origFetch;
  }

  const optionsHtml = readFileSync(join(ROOT, "extension/options.html"), "utf8");
  assert.ok(optionsHtml.includes('role="tablist"'));
  assert.ok(optionsHtml.includes('id="panel-llm"'));
  assert.ok(optionsHtml.includes('id="panel-web"'));
  assert.ok(optionsHtml.includes('id="panel-decision"'));
  assert.ok(!optionsHtml.includes('<option value="jev">'));
  assert.ok(!/\sstyle=/.test(optionsHtml));

  for (const f of ["extension/sidebar.ts", "extension/options.ts"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.match(
      src,
      /const \$id = \(id: string\): any => document\.getElementById\(id\);/,
      `${f} $id helper must call document.getElementById, not itself`,
    );
  }

  const origFetch2 = globalThis.fetch;
  try {
    let seenBody = null;
    globalThis.fetch = async (_url, init) => {
      seenBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), { status: 200 });
    };
    await testProviderConnection({ provider: "openai", apiKey: "k", model: "gpt-6-luna" });
    assert.equal(seenBody.max_completion_tokens, 10);
    assert.equal("max_tokens" in seenBody, false);

    let calls = 0;
    globalThis.fetch = async (_url, init) => {
      calls += 1;
      const body = JSON.parse(init.body);
      if (calls === 1) {
        return new Response(JSON.stringify({ error: { message: "Function tools with reasoning_effort are not supported", param: "reasoning_effort" } }), { status: 400 });
      }
      assert.equal(body.reasoning_effort, "none");
      return new Response(JSON.stringify({ choices: [{ message: { content: "Done" } }] }), { status: 200 });
    };
    const reply = await sendPrompt({
      settings: { provider: "openai", openaiApiKey: "k", openaiBaseUrl: "https://api.openai.com/v1", openaiModel: "gpt-6-luna" },
      message: "hi",
      history: [],
      tools: [{ name: "builtin_calculate", source: "builtin", description: "calc", inputSchema: { type: "object", properties: {} } }],
      executeTool: async () => ({}),
      log: () => {},
    });
    assert.equal(reply.text, "Done");
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = origFetch2;
  }
  console.log("  PASS: Dictionary, Math, tabbed Options UI, and OpenAI max_completion_tokens verified.");
}

// 8. Page Banner & Pause/Resume
{
  const sessionData = {};
  const listeners = [];
  const store = createPauseStore({
    area: {
      get: async (keys) => Object.fromEntries(keys.map((k) => [k, sessionData[k]])),
      set: async (obj) => {
        Object.assign(sessionData, obj);
        const delta = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, { newValue: v }]));
        for (const fn of listeners) fn(delta, "session");
      },
    },
    app: "darshan",
    changes: { addListener: (fn) => listeners.push(fn) },
  });
  await store.load();
  assert.equal(store.isPaused(7), false);
  await store.setPaused(7, true);
  assert.equal(store.isPaused(7), true);
  await store.forget(7);
  assert.equal(store.isPaused(7), false);

  const attrs = {};
  const fakeBtn = {
    disabled: false,
    textContent: "",
    setAttribute: (k, v) => { attrs[k] = v; },
    addEventListener: () => {},
  };
  const pb = mountPauseButton({ button: fakeBtn, appName: "WebMCP Darshan", onToggle: () => {} });
  pb.set(true);
  assert.equal(fakeBtn.textContent, "▶");
  assert.equal(attrs["aria-pressed"], "true");

  const notice = {
    hidden: true,
    children: [],
    ownerDocument: {
      createElement: (tag) => ({ tag, textContent: "", className: "", type: "", addEventListener: () => {} }),
    },
    replaceChildren(...nodes) { this.children = nodes; },
  };
  renderPausedNotice({ node: notice, appName: "WebMCP Darshan", paused: true, onClearChat: () => {} });
  assert.equal(notice.hidden, false);
  assert.equal(notice.children.length, 2);

  const injected = [];
  const banner = createPageBanner({
    ext: { scripting: { executeScript: async (call) => { injected.push(call.args[0]); } } },
    app: "darshan",
    getColors: () => ({ bg: "#111", text: "#eee", edge: "#f2c14e" }),
    textFor: (url) => `Active on ${url}`,
    setInterval: () => 1,
  });
  await banner.show(7, "https://example.com");
  assert.equal(injected[0].show, true);
  await banner.hide();
  assert.equal(injected[1].show, false);
  console.log("  PASS: In-page banner and per-tab pause/resume verified.");
}

console.log("\nALL FEATURE TESTS PASSED (8/8)!");
