import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createKgraphRuntime, assertLanguageModelReady } from "../extension/darshan_kgraph/runtime-factory.ts";
import { runOntologyStep } from "../extension/darshan_kgraph/core/ontology.ts";
import { KgraphStepError } from "../extension/darshan_kgraph/core/errors.ts";
import { initPageTabs, nextTabIndex, setPageTabDisabled, tabSlug } from "../extension/darshan_kgraph/options/page-tabs.ts";
import { parseHTML } from "linkedom";

console.log("Running darshan_kgraph runtime and page tab tests...\n");

const base = {
  provider: "gemini", geminiApiKey: "GEMINI-SECRET", geminiModel: "gemini-x",
  openaiApiKey: "OPENAI-SECRET", openaiBaseUrl: "https://api.openai.com/v1", openaiModel: "gpt-x",
  customBaseUrl: "https://llm.example.test/v1", customApiKey: "", customModel: "local-x",
};
const reply = (body, init = {}) => new Response(JSON.stringify(body), { status: 200, ...init });
const fakeFetch = (handler) => {
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return handler(url, init, calls.length); };
  f.calls = calls;
  return f;
};
const signal = () => new AbortController().signal;

// 1. Missing settings are named, before any request.
{
  const f = fakeFetch(() => reply({}));
  assert.throws(() => createKgraphRuntime({ ...base, geminiApiKey: "" }, { fetch: f }), (e) => e instanceof KgraphStepError && /Google Gemini API key is missing.*Language model/.test(e.message));
  assert.throws(() => assertLanguageModelReady({ ...base, provider: "openai", openaiApiKey: " " }), /OpenAI API key is missing/);
  assert.throws(() => assertLanguageModelReady({ ...base, provider: "custom", customBaseUrl: "" }), /base URL is missing/);
  assert.doesNotThrow(() => assertLanguageModelReady({ ...base, provider: "custom" }), "a custom endpoint may have no key");
  assert.equal(f.calls.length, 0);
  console.log("  PASS: missing key or base URL stops the run and names the setting.");
}

// 2. Gemini: key in a header only, usage mapped.
{
  const f = fakeFetch(() => reply({ candidates: [{ content: { parts: [{ text: '{"ok":1}' }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4 } }));
  const rt = createKgraphRuntime(base, { fetch: f });
  const r = await rt.generate({ system: "SYS", prompt: "PROMPT", signal: signal() });
  assert.equal(r.text, '{"ok":1}');
  assert.deepEqual(r.usage, { inputTokens: 12, outputTokens: 4, totalTokens: 16 });
  const call = f.calls[0];
  assert.ok(call.url.includes("gemini-x:generateContent") && !call.url.includes("SECRET"), "the key is not in the URL");
  assert.equal(call.init.headers["x-goog-api-key"], "GEMINI-SECRET");
  assert.equal(call.body.systemInstruction.parts[0].text, "SYS");
  assert.equal(call.body.contents[0].parts[0].text, "PROMPT");
  const none = await createKgraphRuntime(base, { fetch: fakeFetch(() => reply({ candidates: [{ content: { parts: [{ text: "x" }] } }] })) }).generate({ system: "", prompt: "", signal: signal() });
  assert.equal(none.usage, undefined, "no usage reported, none invented");
  console.log("  PASS: Gemini request shape and usage.");
}

// 3. OpenAI and OpenAI-compatible.
{
  const f = fakeFetch(() => reply({ choices: [{ message: { content: " hi " } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }));
  const r = await createKgraphRuntime({ ...base, provider: "openai" }, { fetch: f }).generate({ system: "S", prompt: "P", signal: signal() });
  assert.equal(r.text, "hi");
  assert.deepEqual(r.usage, { inputTokens: 5, outputTokens: 2, totalTokens: 7 });
  assert.equal(f.calls[0].url, "https://api.openai.com/v1/chat/completions");
  assert.equal(f.calls[0].init.headers.Authorization, "Bearer OPENAI-SECRET");
  assert.deepEqual(f.calls[0].body.messages.map((m) => m.role), ["system", "user"]);

  const g = fakeFetch(() => reply({ choices: [{ message: { content: "ok" } }] }));
  await createKgraphRuntime({ ...base, provider: "custom" }, { fetch: g }).generate({ system: "S", prompt: "P", signal: signal() });
  assert.equal(g.calls[0].url, "https://llm.example.test/v1/chat/completions");
  assert.equal(g.calls[0].init.headers.Authorization, undefined, "no key, no header");
  assert.equal(g.calls[0].body.model, "local-x");
  await assert.rejects(createKgraphRuntime({ ...base, provider: "custom", customBaseUrl: "http://remote.example.test/v1" }, { fetch: g }).generate({ system: "", prompt: "", signal: signal() }), /https/i);
  console.log("  PASS: OpenAI and OpenAI-compatible requests, https required.");
}

// 4. Errors carry the provider text but never the key.
{
  const bad = fakeFetch(() => new Response("quota exceeded for this project", { status: 429, statusText: "Too Many Requests" }));
  await assert.rejects(createKgraphRuntime(base, { fetch: bad }).generate({ system: "", prompt: "", signal: signal() }), (e) => /Google Gemini returned 429.*quota exceeded/.test(e.message) && !/SECRET/.test(e.message));
  const down = fakeFetch(() => { throw new TypeError("Failed to fetch"); });
  await assert.rejects(createKgraphRuntime(base, { fetch: down }).generate({ system: "", prompt: "", signal: signal() }), /Could not reach Google Gemini: Failed to fetch/);
  const empty = fakeFetch(() => reply({ candidates: [] }));
  await assert.rejects(createKgraphRuntime(base, { fetch: empty }).generate({ system: "", prompt: "", signal: signal() }), /empty response/);
  const ac = new AbortController();
  const aborting = fakeFetch(() => { ac.abort(); throw new DOMException("aborted", "AbortError"); });
  await assert.rejects(createKgraphRuntime(base, { fetch: aborting }).generate({ system: "", prompt: "", signal: ac.signal }), (e) => e.name === "AbortError");
  console.log("  PASS: HTTP, network, empty and abort errors; no key in messages.");
}

// 5. The runtime drives the ontology step end to end.
{
  const prompt = readFileSync("extension/prompts/ontology.md", "utf8");
  const model = JSON.stringify({ mainTopic: "Photosynthesis", topics: [{ label: "Photosynthesis", definition: "d", origin: "session" }], relations: [] });
  const f = fakeFetch(() => reply({ candidates: [{ content: { parts: [{ text: model }] } }] }));
  const rt = createKgraphRuntime(base, { fetch: f, now: () => 42 });
  const text = "Please explain photosynthesis in simple words for a school project. ".repeat(12);
  const r = await runOntologyStep({ sources: { sessionId: "s", messages: [{ sender: "user", text }] }, existing: null, runtime: rt, prompts: { ontology: prompt }, signal: signal() });
  assert.equal(r.status, "ok");
  assert.equal(r.record.updatedAt, 42);
  assert.deepEqual(r.usage, { calls: 1, tokens: null }, "not reported when the provider sends no usage");
  console.log("  PASS: runtime drives the ontology step.");
}

// 6. Page tab helpers.
{
  assert.equal(nextTabIndex("ArrowRight", 2, 3), 0);
  assert.equal(nextTabIndex("ArrowLeft", 0, 3), 2);
  assert.equal(nextTabIndex("Home", 2, 3), 0);
  assert.equal(nextTabIndex("End", 0, 3), 2);
  assert.equal(nextTabIndex("a", 0, 3), null);
  assert.equal(tabSlug("Session view"), "session-view");
  const html = readFileSync("extension/options.html", "utf8");
  assert.match(html, /id="pageTabs"[^>]*hidden/);
  assert.match(html, /data-page-tab="Settings"/);
  assert.ok(html.indexOf('id="closeOptionsBtn"') < html.indexOf('id="pageTabs"'), "Close stays at the top");
  const tabs = readFileSync("extension/darshan_kgraph/options/page-tabs.ts", "utf8");
  assert.match(tabs, /doc\.body\.dataset\.activeTab/, "the active tab is marked on <body> for per-tab page width");
  const css = readFileSync("extension/styles.css", "utf8");
  assert.match(css, /body\.options-body\[data-active-tab\]\s*\{\s*max-width:\s*none/, "every tab uses the full width");
  assert.ok(!/<select id="graph(Layout|Renderer)"/.test(html), "Layout and Renderer are segmented controls, not selects");
  assert.ok(html.lastIndexOf("settings-legal-notice") > html.lastIndexOf("</section>"), "legal footer sits outside all tab panels");

  const { document } = parseHTML(`<!doctype html><html><body>
    <div id="pageTabs" role="tablist"></div>
    <section id="page-settings" data-page-tab="Settings"></section>
    <section id="page-sessions" data-page-tab="Sessions" hidden></section>
    <section id="page-graph" data-page-tab="Graph" data-tab-disabled="Select a session on the Sessions tab first" hidden></section>
  </body></html>`);
  Object.defineProperty(document, "location", { value: { hash: "#graph" } });
  initPageTabs(document);
  const graphBtn = document.getElementById("pagetab-graph");
  assert.equal(graphBtn.getAttribute("aria-disabled"), "true");
  assert.equal(graphBtn.title, "Select a session on the Sessions tab first");
  assert.equal(document.getElementById("pagetab-settings").getAttribute("aria-selected"), "true", "disabled #graph hash falls back to first enabled tab");
  graphBtn.click();
  assert.equal(document.getElementById("pagetab-settings").getAttribute("aria-selected"), "true", "clicking disabled Graph tab does nothing");
  setPageTabDisabled(document, "graph", false);
  assert.equal(graphBtn.getAttribute("aria-disabled"), null);
  assert.equal(graphBtn.title, "");
  graphBtn.click();
  assert.equal(graphBtn.getAttribute("aria-selected"), "true", "Graph tab opens once a session is selected");
  setPageTabDisabled(document, "graph", true, "Select a session on the Sessions tab first");
  assert.equal(document.getElementById("pagetab-sessions").getAttribute("aria-selected"), "true", "clearing session while on Graph returns to Sessions");
  console.log("  PASS: page tab keys, slugs, common footer, disabled Graph tab and options markup.");
}

console.log("\nALL KGRAPH RUNTIME TESTS PASSED!");
