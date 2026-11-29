import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { encodeToolName, decodeToolName, isTrustworthyUrl } from "../extension/utils.js";
import {
  generateTemplateFromSchema,
  toGeminiDeclarations,
  toOpenAITools,
} from "../extension/schema.js";
import { cappedResult } from "../extension/providers.js";
import { encryptString, decryptString, isEncrypted } from "../extension/crypto.js";
import { providerReady } from "../extension/storage.js";
import { testProviderConnection } from "../extension/connection-tester.js";

console.log("Running 10 Major Use Case Hermetic Tests...\n");

// ====================================================
// Test 1: Tool Name Encoding & Frame Attribution
// ====================================================
console.log("Test 1: Tool name encoding & frame attribution");
const topEncoded = encodeToolName(0, "fetch_profile");
assert.equal(topEncoded, "_0_fetch_profile");
assert.deepEqual(decodeToolName(topEncoded), { frameId: 0, name: "fetch_profile" });

const subEncoded = encodeToolName(4, "submit_order");
assert.equal(subEncoded, "_4_submit_order");
assert.deepEqual(decodeToolName(subEncoded), { frameId: 4, name: "submit_order" });

const complexEncoded = encodeToolName(2, "action_step_one_v2");
assert.equal(complexEncoded, "_2_action_step_one_v2");
assert.deepEqual(decodeToolName(complexEncoded), { frameId: 2, name: "action_step_one_v2" });
console.log("  PASS: Tool names correctly encode and decode frame attribution.");

// ====================================================
// Test 2: Schema Template Generation for Manual Invocation
// ====================================================
console.log("Test 2: Schema template generation for manual invocation");
const schema = {
  type: "object",
  properties: {
    query: { type: "string", default: "search text" },
    maxItems: { type: "integer", minimum: 5 },
    activeOnly: { type: "boolean" },
    tags: { type: "array", items: { type: "string", enum: ["news", "tech"] } },
    metadata: {
      type: "object",
      properties: {
        author: { type: "string" },
      },
    },
  },
};
const template = generateTemplateFromSchema(schema);
assert.equal(template.query, "search text");
assert.equal(template.maxItems, 5);
assert.equal(template.activeOnly, false);
assert.deepEqual(template.tags, ["news"]);
assert.equal(template.metadata.author, "example_string");
console.log("  PASS: generateTemplateFromSchema populates realistic invocation templates.");

// ====================================================
// Test 3: Gemini Function Declarations Mapping
// ====================================================
console.log("Test 3: Gemini function declarations mapping");
const toolsForGemini = [
  {
    name: "read_page",
    description: "Reads page contents",
    frameId: 0,
    origin: "https://site-a.com",
    inputSchema: { type: "object", properties: { page: { type: "string" } } },
  },
  {
    name: "widget_action",
    description: "Interacts with iframe widget",
    frameId: 1,
    origin: "https://site-b.com",
    inputSchema: { type: "object", properties: { id: { type: "number" } } },
  },
];
const geminiDecls = toGeminiDeclarations(toolsForGemini);
assert.equal(geminiDecls.length, 2);
assert.equal(geminiDecls[0].name, "_0_read_page");
assert.equal(geminiDecls[0].description, "[origin: https://site-a.com] Reads page contents");
assert.deepEqual(geminiDecls[0].parameters, toolsForGemini[0].inputSchema);
assert.equal(geminiDecls[1].name, "_1_widget_action");
assert.equal(geminiDecls[1].description, "[origin: https://site-b.com] Interacts with iframe widget");
console.log("  PASS: toGeminiDeclarations maps tools and handles mixed-origin prefixes.");

// ====================================================
// Test 4: OpenAI Tools Format Mapping
// ====================================================
console.log("Test 4: OpenAI tools format mapping");
const singleOriginTools = [
  {
    name: "list_items",
    description: "Lists all items",
    frameId: 0,
    origin: "https://site-a.com",
    inputSchema: { type: "object", properties: { limit: { type: "number" } } },
  },
];
const openaiTools = toOpenAITools(singleOriginTools);
assert.equal(openaiTools.length, 1);
assert.equal(openaiTools[0].type, "function");
assert.equal(openaiTools[0].function.name, "_0_list_items");
assert.equal(openaiTools[0].function.description, "Lists all items");
assert.deepEqual(openaiTools[0].function.parameters, singleOriginTools[0].inputSchema);
console.log("  PASS: toOpenAITools maps to standard function schema.");

// ====================================================
// Test 5: Tool Execution Output Truncation
// ====================================================
console.log("Test 5: Tool execution output truncation");
const normalOutput = { success: true, count: 42 };
assert.deepEqual(cappedResult(normalOutput), normalOutput);

const hugeString = "A".repeat(40000);
const capped = cappedResult(hugeString);
assert.equal(typeof capped, "string");
assert.ok(capped.includes("[truncated 8000 chars]"));
assert.equal(capped.slice(0, 32000), "A".repeat(32000));
console.log("  PASS: cappedResult preserves normal results and cleanly caps oversized outputs.");

// ====================================================
// Test 6: AES-GCM-256 Vault Encryption & Decryption
// ====================================================
console.log("Test 6: AES-GCM-256 vault encryption & decryption");
const rawKey = "sk-ant-test-secret-api-key-998877";
const encrypted = await encryptString(rawKey);
assert.ok(isEncrypted(encrypted), "Encrypted string must match encryption format");
assert.ok(encrypted.startsWith("__WEBMCP_ENC__:v1:"), "Encrypted string must have prefix");
assert.notEqual(encrypted, rawKey, "Ciphertext must not be plaintext");

const decrypted = await decryptString(encrypted);
assert.equal(decrypted, rawKey, "Decrypted text must match original plaintext");

assert.equal(await encryptString(""), "");
assert.equal(await decryptString("plain-unencrypted-string"), "plain-unencrypted-string");
console.log("  PASS: Credentials encrypt with AES-GCM and decrypt cleanly.");

// ====================================================
// Test 7: Provider Configuration Readiness Check
// ====================================================
console.log("Test 7: Provider configuration readiness check");
assert.equal(providerReady({ provider: "gemini", geminiApiKey: "" }), false);
assert.equal(providerReady({ provider: "gemini", geminiApiKey: "some-key" }), true);
assert.equal(providerReady({ provider: "openai", openaiApiKey: "" }), false);
assert.equal(providerReady({ provider: "openai", openaiApiKey: "sk-..." }), true);
assert.equal(providerReady({ provider: "custom", customApiKey: "" }), false);
assert.equal(providerReady({ provider: "custom", customApiKey: "cust-key" }), true);
console.log("  PASS: Provider readiness accurately reflects key presence across providers.");

// ====================================================
// Test 8: Diagnostic Probe Request Construction & Latency
// ====================================================
console.log("Test 8: Diagnostic probe request construction & latency");
const originalFetch = globalThis.fetch;
try {
  let capturedFetch = null;
  globalThis.fetch = async (url, options) => {
    capturedFetch = { url, options };
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      async json() {
        if (url.includes("generativelanguage")) {
          return { candidates: [{ content: { parts: [{ text: "OK" }] } }] };
        }
        return { choices: [{ message: { content: "OK" } }] };
      },
    };
  };

  const geminiRes = await testProviderConnection({
    provider: "gemini",
    apiKey: "test-gemini-key-123",
    model: "gemini-2.5-flash",
  });
  assert.equal(geminiRes.reply, "OK");
  assert.ok(typeof geminiRes.latencyMs === "number" && geminiRes.latencyMs >= 0);
  assert.equal(capturedFetch.options.headers["x-goog-api-key"], "test-gemini-key-123");
  assert.ok(capturedFetch.url.includes("gemini-2.5-flash:generateContent"));

  const openaiRes = await testProviderConnection({
    provider: "openai",
    apiKey: "test-openai-key-456",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  });
  assert.equal(openaiRes.reply, "OK");
  assert.ok(typeof openaiRes.latencyMs === "number" && openaiRes.latencyMs >= 0);
  assert.equal(capturedFetch.options.headers.Authorization, "Bearer test-openai-key-456");
  assert.equal(capturedFetch.url, "https://api.openai.com/v1/chat/completions");
} finally {
  globalThis.fetch = originalFetch;
}
console.log("  PASS: Diagnostic connection tester constructs correct probe requests.");

// ====================================================
// Test 9: WebMCP Polyfill Registration & Execution
// ====================================================
console.log("Test 9: WebMCP polyfill registration & execution");
const polyfillCode = fs.readFileSync(path.resolve("public/js/webmcp-polyfill.js"), "utf-8");
let changeEventFired = false;
const fakeDoc = {
  dispatchEvent(evt) {
    if (evt.type === "webmcp-tools-changed") changeEventFired = true;
  },
};
const fakeWin = {
  document: fakeDoc,
  navigator: {},
  CustomEvent: class CustomEvent {
    constructor(type) {
      this.type = type;
    }
  },
};
fakeDoc.window = fakeWin;
const polyfillContext = vm.createContext({
  document: fakeDoc,
  window: fakeWin,
  navigator: fakeWin.navigator,
  CustomEvent: fakeWin.CustomEvent,
  Map,
  Set,
  console,
});
vm.runInContext(polyfillCode, polyfillContext);

assert.ok(fakeDoc.modelContext, "document.modelContext must be initialized by polyfill");
fakeDoc.modelContext.registerTool({
  name: "calculate_sum",
  description: "Calculates sum of two numbers",
  inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } } },
  annotations: { readOnlyHint: true },
  execute: ({ a, b }) => a + b,
});

assert.equal(changeEventFired, true, "registerTool must trigger webmcp-tools-changed event");
const toolsList = await fakeDoc.modelContext.getTools();
assert.equal(toolsList.length, 1);
assert.equal(toolsList[0].name, "calculate_sum");
assert.equal(toolsList[0].annotations.readOnlyHint, true);

const execResult = await fakeDoc.modelContext.executeTool("calculate_sum", { a: 15, b: 27 });
assert.equal(execResult, 42, "executeTool must return the computed result");
console.log("  PASS: WebMCP polyfill registers, lists, and executes tools.");

// ====================================================
// Test 10: Potentially-Trustworthy URL Validation
// ====================================================
console.log("Test 10: Potentially-trustworthy URL validation");
const secureUrls = [
  "https://example.com",
  "https://secure.service.io:8443/api/v1",
  "http://localhost:8000",
  "http://127.0.0.1:3000/test",
  "http://[::1]:9000",
];
for (const u of secureUrls) {
  assert.equal(isTrustworthyUrl(u), true, `Expected ${u} to be trustworthy`);
}

const insecureUrls = [
  "http://insecure-domain.com",
  "http://192.168.1.10:8000",
  "http://10.0.0.1",
  "ftp://example.com/file",
  "javascript:alert(1)",
  "not-a-valid-url",
];
for (const u of insecureUrls) {
  assert.equal(isTrustworthyUrl(u), false, `Expected ${u} to NOT be trustworthy`);
}
console.log("  PASS: isTrustworthyUrl strictly adheres to HTTPS and loopback boundaries.");

console.log("\nALL 10 MAJOR USE CASE TESTS PASSED SUCCESSFULLY! (10/10)");
