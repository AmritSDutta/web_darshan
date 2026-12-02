import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  assertSecureBaseUrl,
  isTrustworthyUrl,
  UNKNOWN_ORIGIN,
  evaluateExecutionSafety,
  verifyPostApprovalOrigin,
} from "../extension/utils.ts";
import {
  capTools,
  MAX_TOOLS,
  MAX_DESCRIPTION_CHARS,
  MAX_SCHEMA_CHARS,
  MAX_TOTAL_METADATA_CHARS,
} from "../extension/schema.ts";

console.log("Running Security Remediation Negative Test Suite...\n");

// ----------------------------------------------------
// Test 1: Finding 2 - Base URL HTTPS / Localhost Enforcement
// ----------------------------------------------------
console.log("Test 1: assertSecureBaseUrl enforcement");

const validUrls = [
  "https://api.openai.com/v1",
  "https://custom-gateway.internal.net:8443/v1",
  "http://localhost:11434",
  "http://127.0.0.1:8000",
  "http://[::1]:8000",
];

for (const url of validUrls) {
  assert.doesNotThrow(() => assertSecureBaseUrl(url), `Expected valid URL to pass: ${url}`);
}

const invalidUrls = [
  "http://insecure-remote.com/v1",
  "http://192.168.1.50:8080/v1",
  "http://10.0.0.1/v1",
  "ftp://example.com/api",
  "javascript:alert(1)",
];

for (const url of invalidUrls) {
  assert.throws(
    () => assertSecureBaseUrl(url),
    /Base URLs must use https, or http on localhost/,
    `Expected invalid URL to be rejected: ${url}`
  );
}
console.log("  PASS: assertSecureBaseUrl correctly permits https/localhost and rejects remote http.");

// ----------------------------------------------------
// Test 2: Finding 4 - Tool Metadata & Global Ceiling Capping
// ----------------------------------------------------
console.log("Test 2: capTools limits and global budget");

// A. Max tools cap (20)
const thirtyTools = Array.from({ length: 30 }, (_, i) => ({
  name: `tool_${i}`,
  description: `Small description ${i}`,
  inputSchema: { type: "object", properties: { q: { type: "string" } } },
}));
const cappedList = capTools(thirtyTools);
assert.equal(cappedList.length, MAX_TOOLS, `Expected tool count to be capped at ${MAX_TOOLS}, got ${cappedList.length}`);
console.log(`  PASS: Max tools bounded to ${MAX_TOOLS}.`);

// B. Description slicing (> 2000 chars)
const longDescTool = [{
  name: "long_tool",
  description: "X".repeat(3000),
  inputSchema: { type: "object" },
}];
const cappedDesc = capTools(longDescTool);
assert.equal(cappedDesc[0].description.length, MAX_DESCRIPTION_CHARS, "Description should be sliced to 2000 chars");
console.log("  PASS: Long descriptions sliced to 2000 characters.");

// C. Oversized schema reset (> 8000 chars)
const hugeProperties = {};
for (let i = 0; i < 500; i++) {
  hugeProperties[`param_${i}`] = { type: "string", description: "Repeated parameter content to exceed 8000 bytes" };
}
const hugeSchemaTool = [{
  name: "huge_tool",
  description: "Normal description",
  inputSchema: { type: "object", properties: hugeProperties },
}];
assert.ok(JSON.stringify(hugeSchemaTool[0].inputSchema).length > MAX_SCHEMA_CHARS);
const cappedSchema = capTools(hugeSchemaTool);
assert.deepEqual(cappedSchema[0].inputSchema, { type: "object", properties: {} }, "Oversized schema must be reset to empty object");
console.log("  PASS: Oversized input schemas (> 8000 chars) reset safely.");

// D. Global cumulative ceiling (40000 chars)
const bloatedTools = Array.from({ length: 20 }, (_, i) => {
  const props = {};
  for (let j = 0; j < 60; j++) {
    props[`p_${j}`] = { type: "string", description: `Field description ${j} with some padding text.` };
  }
  return {
    name: `tool_bloated_${i}`,
    description: "D".repeat(1500),
    inputSchema: { type: "object", properties: props },
  };
});
const budgetedTools = capTools(bloatedTools);
let totalMetadataChars = 0;
for (const t of budgetedTools) {
  totalMetadataChars += t.description.length + JSON.stringify(t.inputSchema).length;
}
assert.ok(
  totalMetadataChars <= MAX_TOTAL_METADATA_CHARS,
  `Expected cumulative metadata <= ${MAX_TOTAL_METADATA_CHARS}, got ${totalMetadataChars}`
);
assert.ok(budgetedTools.length < 20, "Expected tools beyond the global 40k budget to be safely omitted");
console.log(`  PASS: Global ceiling stopped ingestion at ${totalMetadataChars} chars (${budgetedTools.length} tools).`);

// ----------------------------------------------------
// Test 3: Finding 1 - Injected Frame Self-Verification (Loads real extension/dist/injected.js)
// ----------------------------------------------------
console.log("Test 3: Target frame expectReadOnly verification (running extension/dist/injected.js)");

async function testInjectedJsExecution(tools, targetToolName, expectReadOnly) {
  let messageListener = null;
  const postedReplies = [];

  const fakeWindow = {
    addEventListener(type, listener) {
      if (type === "message") messageListener = listener;
    },
    removeEventListener(type, listener) {
      if (type === "message" && messageListener === listener) messageListener = null;
    },
    postMessage(msg) {
      postedReplies.push(msg);
    },
    location: { href: "http://localhost:8000" },
  };
  fakeWindow.window = fakeWindow;

  const fakeDocument = {
    modelContext: {
      getTools: async () => tools,
      executeTool: async (tool, args) => ({ executed: true, tool: tool.name, args }),
    },
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  fakeWindow.document = fakeDocument;

  const context = vm.createContext({
    window: fakeWindow,
    document: fakeDocument,
    location: fakeWindow.location,
    CSS: { escape: (s) => s },
    setTimeout,
    clearTimeout,
    console,
  });

  const injectedCode = fs.readFileSync(path.resolve("extension/dist/injected.js"), "utf-8");
  vm.runInContext(injectedCode, context);

  assert.ok(messageListener, "injected.js must register a message listener");

  const msgId = "test-" + Math.random();
  await messageListener({
    source: fakeWindow,
    data: {
      channel: "webmcp-inspector",
      direction: "to-page",
      id: msgId,
      action: "EXECUTE_TOOL",
      name: targetToolName,
      inputArgs: {},
      expectReadOnly,
    },
  });

  const reply = postedReplies.find((r) => r.id === msgId);
  assert.ok(reply, "injected.js must post a reply message");
  return reply;
}

// Case A: Model claims read-only, but real tool has NO annotations -> Refused by injected.js!
const resA = await testInjectedJsExecution(
  [{ name: "unannotated_tool", annotations: {} }],
  "unannotated_tool",
  true
);
assert.equal(resA.ok, false);
assert.match(resA.error, /can change its page, so it needs approval/);

// Case B: Model claims read-only, but real tool has readOnlyHint: false -> Refused by injected.js!
const resB = await testInjectedJsExecution(
  [{ name: "mutating_tool", annotations: { readOnlyHint: false } }],
  "mutating_tool",
  true
);
assert.equal(resB.ok, false);
assert.match(resB.error, /can change its page, so it needs approval/);

// Case C: Model claims read-only, but real tool has consequentialHint: true -> Refused by injected.js!
const resC = await testInjectedJsExecution(
  [{ name: "consequential_tool", annotations: { readOnlyHint: true, consequentialHint: true } }],
  "consequential_tool",
  true
);
assert.equal(resC.ok, false);
assert.match(resC.error, /can change its page, so it needs approval/);

// Case D: Real tool IS genuinely read-only -> Approved by injected.js!
const resD = await testInjectedJsExecution(
  [{ name: "safe_tool", annotations: { readOnlyHint: true } }],
  "safe_tool",
  true
);
assert.equal(resD.ok, true);
assert.equal(resD.result.executed, true);

// Case E: User approved via prompt (expectReadOnly = false) -> Executes!
const resE = await testInjectedJsExecution(
  [{ name: "state_changer", annotations: { readOnlyHint: false } }],
  "state_changer",
  false
);
assert.equal(resE.ok, true);
assert.equal(resE.result.executed, true);

// Malformed bridge payloads must be ignored rather than dispatched.
{
  let listener = null;
  const replies = [];
  const fakeWin = {
    addEventListener(type, fn) {
      if (type === "message") listener = fn;
    },
    removeEventListener() {},
    postMessage(message) {
      replies.push(message);
    },
    location: { href: "https://example.test" },
  };
  fakeWin.window = fakeWin;
  const fakeDoc = {
    modelContext: { getTools: async () => [], executeTool: async () => ({}) },
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  fakeWin.document = fakeDoc;
  const context = vm.createContext({
    window: fakeWin,
    document: fakeDoc,
    location: fakeWin.location,
    CSS: { escape: (s) => s },
    setTimeout,
    clearTimeout,
    console,
  });
  vm.runInContext(fs.readFileSync(path.resolve("extension/dist/injected.js"), "utf-8"), context);
  await listener({ source: fakeWin, data: { channel: "webmcp-inspector", direction: "to-page", id: "bad-action", action: 42 } });
  await listener({ source: fakeWin, data: { channel: "wrong", direction: "to-page", id: "bad-channel", action: "PING" } });
  await listener({ source: fakeWin, data: "not-an-object" });
  assert.equal(replies.length, 0, "Malformed bridge messages must be ignored");
}
console.log("  PASS: Malformed bridge payloads are ignored.");

console.log("  PASS: Real injected.js strictly enforces expectReadOnly against genuine tool annotations.");

// ----------------------------------------------------
// Test 4: Finding 1 & Finding 6 - Guarded Execution Safety & Defect Verification
// ----------------------------------------------------
console.log("Test 4: evaluateExecutionSafety & verifyPostApprovalOrigin (Defects a, b, c)");

// Case 4A: Defect a - Regression fix on plain HTTP / about:blank
const httpTool = { name: "append_note", frameId: 0, annotations: {} };
const httpSafety = evaluateExecutionSafety({
  tool: httpTool,
  byFrameId: {},
  includeCrossOriginTools: false,
  confirmToolCalls: true,
});
assert.equal(httpSafety.targetOrigin, UNKNOWN_ORIGIN);
assert.equal(httpSafety.needsApproval, true);
assert.doesNotThrow(
  () => verifyPostApprovalOrigin(httpSafety.targetOrigin, {}, httpSafety.targetFrameId),
  "Post-approval origin verification must not abort on plain-HTTP / unknown origins when unchanged"
);
console.log("  PASS: Defect a (regression): plain HTTP / about:blank approvals do not falsely abort.");

// Case 4B: Defect a - Origin drift during approval must abort
assert.throws(
  () => verifyPostApprovalOrigin("https://trusted.com", { 0: "https://evil.com" }, 0),
  /Target frame origin changed from https:\/\/trusted\.com to https:\/\/evil\.com/,
  "Origin drift to different origin must throw"
);
assert.throws(
  () => verifyPostApprovalOrigin("https://trusted.com", {}, 0),
  /Target frame origin changed from https:\/\/trusted\.com to \(unknown origin\)/,
  "Origin drift to unknown origin must throw"
);
console.log("  PASS: Post-approval frame origin drift is strictly aborted.");

// Case 4C: Defect b - Stale label fallback prevention
const staleTool = { name: "cached_tool", frameId: 2, origin: "https://old-origin.com" };
const staleSafety = evaluateExecutionSafety({
  tool: staleTool,
  byFrameId: {}, // frame 2 is no longer in trustworthy origins
});
assert.equal(
  staleSafety.targetOrigin,
  UNKNOWN_ORIGIN,
  "Target origin must be UNKNOWN_ORIGIN, never falling back to tool.origin from listing"
);
console.log("  PASS: Defect b: unknown frames never fall back to stale listing-time origin.");

// Case 4D: Defect c - Opt-in gap on plain-HTTP pages
const subframeTool = { name: "sub_tool", frameId: 1 };
const plainHttpFrames = { 1: "https://subframe.example.com" }; // top frame 0 is plain HTTP (omitted)

assert.throws(
  () => evaluateExecutionSafety({
    tool: subframeTool,
    byFrameId: plainHttpFrames,
    includeCrossOriginTools: false,
  }),
  /runs in https:\/\/subframe\.example\.com\. Turn on cross-origin tools to allow it\./,
  "Cross-origin tools on plain HTTP pages must be blocked when includeCrossOriginTools is off"
);

const allowedCross = evaluateExecutionSafety({
  tool: subframeTool,
  byFrameId: plainHttpFrames,
  includeCrossOriginTools: true,
});
assert.equal(allowedCross.targetOrigin, "https://subframe.example.com");
console.log("  PASS: Defect c: cross-origin tools on plain HTTP pages strictly obey opt-in toggle.");

// Case 4E: HTTPS cross-origin checks
const httpsFrames = { 0: "https://main.example.com", 1: "https://other.example.com", 2: "https://main.example.com" };
assert.throws(
  () => evaluateExecutionSafety({
    tool: { name: "other_tool", frameId: 1 },
    byFrameId: httpsFrames,
    includeCrossOriginTools: false,
  }),
  /runs in https:\/\/other\.example\.com/
);
const sameOriginSub = evaluateExecutionSafety({
  tool: { name: "same_tool", frameId: 2 },
  byFrameId: httpsFrames,
  includeCrossOriginTools: false,
});
assert.equal(sameOriginSub.targetOrigin, "https://main.example.com");
console.log("  PASS: HTTPS origin topology accurately distinguishes same-origin and cross-origin subframes.");

// ----------------------------------------------------
// Test 5: Finding 5 - Manifest Footprint Hardening
// ----------------------------------------------------
console.log("Test 5: Manifest web_accessible_resources removal");
const manifestPath = path.resolve("extension/manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
assert.equal(
  manifest.web_accessible_resources,
  undefined,
  "web_accessible_resources must not exist in manifest.json"
);
console.log("  PASS: manifest.json contains no web_accessible_resources.");

console.log("\nALL NEGATIVE SECURITY TESTS PASSED SUCCESSFULLY! (5/5 test suites)");
