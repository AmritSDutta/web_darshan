import assert from "node:assert/strict";

import { buildAgentTools, routeTool, executeRouted } from "../extension/tools.ts";
import { toGeminiDeclarations } from "../extension/schema.ts";
import {
  toPageViewCommand,
  pageViewResult,
  pageViewInPage,
  MAX_PASSAGES,
  MAX_PASSAGE_CHARS,
} from "../extension/page-highlight.ts";
import { stem, queryTerms, splitUnits, rankVisibleText, llmFreeHighlight } from "../extension/llm-free-highlights.ts";

console.log("Running highlight test suite...\n");

// 1. Command validation
{
  assert.deepEqual(toPageViewCommand("builtin_read_visible", {}), { action: "read" });
  assert.deepEqual(toPageViewCommand("builtin_highlight", { clear: true }), { action: "clear" });
  const cmd = toPageViewCommand("builtin_highlight", { passages: ["  Refund   policy ", "refund policy", "x", 5, "ok text"] });
  assert.deepEqual(cmd, { action: "highlight", passages: ["Refund policy", "ok text"] });
  assert.equal(toPageViewCommand("builtin_highlight", { passages: ["a".repeat(900)] }).passages[0].length, MAX_PASSAGE_CHARS);
  const many = Array.from({ length: 80 }, (_, i) => `passage ${i}`);
  assert.equal(toPageViewCommand("builtin_highlight", { passages: many }).passages.length, MAX_PASSAGES);
  assert.throws(() => toPageViewCommand("builtin_highlight", {}), /passages/);
  assert.throws(() => toPageViewCommand("builtin_highlight", { passages: ["x"] }), /at least one/);
  assert.throws(() => pageViewResult("builtin_highlight", { ok: false, error: "nope" }), /nope/);
  assert.deepEqual(pageViewResult("builtin_read_visible", { ok: true, text: "hi" }), { text: "hi", truncated: false });
  console.log("  PASS: highlight command validation and result shaping.");
}

// 2. In-page function without a real browser: clear works, missing Highlight API reports an error.
{
  const doc = {
    body: {},
    documentElement: { clientWidth: 100, clientHeight: 100 },
    adoptedStyleSheets: [],
    createTreeWalker: () => ({ nextNode: () => null }),
    createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }),
  };
  const env = { document: doc, window: { innerWidth: 100, innerHeight: 100, getComputedStyle: () => ({}) } };
  assert.deepEqual(pageViewInPage({ action: "clear" }, env), { ok: true, highlighted: 0, matched: [], not_found: [] });
  assert.deepEqual(pageViewInPage({ action: "read" }, env), { ok: true, text: "", truncated: false });
  const res = pageViewInPage({ action: "highlight", passages: ["abc"] }, env);
  assert.equal(res.ok, false);
  assert.match(res.error, /Custom Highlight API/);
  console.log("  PASS: pageViewInPage clear, empty read and unsupported-browser paths.");
}

// 3. Tool offering follows highlightMode
{
  const names = (settings) => buildAgentTools({ settings, canReadPage: true }).map((t) => t.name);
  assert.ok(names({ highlightMode: "llm" }).includes("builtin_read_visible"));
  assert.ok(names({ highlightMode: "llm" }).includes("builtin_highlight"));
  // AI-free is the default: without an explicit "llm" the model is not offered the highlight tools.
  for (const settings of [{}, { highlightMode: "local" }]) {
    assert.ok(!names(settings).includes("builtin_highlight"));
    assert.ok(!names(settings).includes("builtin_read_visible"));
  }
  assert.ok(!buildAgentTools({ settings: {}, canReadPage: false }).some((t) => t.name === "builtin_highlight"));
  assert.equal(routeTool("builtin_highlight", null), "view");

  let seen = "";
  await executeRouted({ name: "builtin_highlight", args: { clear: true }, frameId: null, settings: {}, runView: async (n) => { seen = n; return {}; }, runPage: async () => {} });
  assert.equal(seen, "builtin_highlight");
  await assert.rejects(executeRouted({ name: "builtin_highlight", args: {}, frameId: null, settings: {}, runPage: async () => {} }), /not available/);

  const decl = toGeminiDeclarations(buildAgentTools({ settings: { highlightMode: "llm" }, canReadPage: true })).find((d) => d.name === "builtin_highlight");
  assert.ok(decl.parameters.properties.passages.items.type === "string");
  console.log("  PASS: highlight tools are offered only in AI mode and routed correctly.");
}

// 4. AI-free ranking
{
  assert.deepEqual(["policies", "refunds", "running", "boxes", "class"].map(stem), ["policy", "refund", "run", "box", "class"]);
  assert.deepEqual(queryTerms("Show me the refund policies"), ["refund", "policy"]);
  assert.deepEqual(queryTerms("the and of"), []);
  assert.deepEqual(splitUnits("One thing. Another thing.\nHeading"), ["One thing.", "Another thing.", "Heading"]);

  const text = "Pricing\nOur refund policy allows returns within 30 days. Shipping is free over $50.\nContact support about refunds.\nThe weather is sunny.";
  const ranked = rankVisibleText("refund policy", text);
  assert.deepEqual(ranked.terms, ["refund", "policy"]);
  assert.equal(ranked.passages[0], "Our refund policy allows returns within 30 days.");
  assert.ok(ranked.passages.includes("Contact support about refunds."));
  assert.ok(!ranked.passages.some((p) => p.includes("weather")));
  assert.deepEqual(rankVisibleText("zebra", text).passages, []);
  assert.equal(rankVisibleText("refund", text, 1).passages.length, 1);
  console.log("  PASS: AI-free ranking handles stop words, stemming and no-match.");
}

// 5. AI-free flow with a fake page runner (no provider, no network)
{
  const calls = [];
  const run = async (cmd) => {
    calls.push(cmd.action);
    if (cmd.action === "read") return { ok: true, text: "Refund policy details here.\nUnrelated line." };
    if (cmd.action === "highlight") return { ok: true, highlighted: cmd.passages.length };
    return { ok: true };
  };
  const done = await llmFreeHighlight("refund policy", run);
  assert.deepEqual(calls, ["read", "highlight"]);
  assert.equal(done.ok, true);
  assert.equal(done.highlighted, 1);
  assert.match(done.message, /no AI model/);
  assert.ok(!done.message.includes("details here"));

  calls.length = 0;
  const none = await llmFreeHighlight("zebra", run);
  assert.deepEqual(calls, ["read", "clear"]);
  assert.match(none.message, /Nothing on screen/);

  calls.length = 0;
  const empty = await llmFreeHighlight("the and", run);
  assert.equal(empty.ok, false);
  assert.deepEqual(calls, []);
  console.log("  PASS: AI-free highlight flow reads, ranks, highlights, and never echoes page text.");
}

console.log("\nALL HIGHLIGHT TESTS PASSED (5/5)!");
