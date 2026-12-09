import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

globalThis.IDBKeyRange = IDBKeyRange;
globalThis.indexedDB = new IDBFactory();

const { encryptString, decryptString } = await import("../extension/crypto.ts");
const { createSessionStore } = await import("../extension/darshan_kgraph/store/session-store.ts");
const { deleteAllMemory, measureMemory, idbRowsBytes, sizeText, VAULT_DB_NAME } = await import("../extension/darshan_kgraph/memory.ts");
const { TAB_HISTORY_KEY, EXTENSION_TABS_KEY } = await import("../extension/darshan_kgraph/page-root.ts");
const { pauseKey } = await import("../extension/pause.ts");

console.log("Running Memory tab tests...\n");

const area = (init = {}) => {
  const m = { ...init };
  return {
    m,
    async get(keys) { const ks = keys == null ? Object.keys(m) : Array.isArray(keys) ? keys : [keys]; return Object.fromEntries(ks.filter((k) => k in m).map((k) => [k, m[k]])); },
    async set(o) { Object.assign(m, o); },
    async remove(keys) { for (const k of Array.isArray(keys) ? keys : [keys]) delete m[k]; },
    async getBytesInUse() { return new TextEncoder().encode(JSON.stringify(m)).length; },
  };
};

async function setup() {
  const store = await createSessionStore(globalThis.indexedDB, () => 5);
  await store.appendTurn({ sessionId: "s1", rootAddress: "https://en.wikipedia.org", userPrompt: "What is photosynthesis?", agentMessage: "Light into sugar." });
  await store.saveRun("s1", { record: { version: 1, sessionId: "s1", rootAddress: "https://en.wikipedia.org", topics: [{ id: "p", label: "P", definition: "d", origin: "session" }], relations: [], createdAt: 1, updatedAt: 2 } });
  const secret = await encryptString("sk-SECRET-KEY");
  const local = area({ provider: "gemini", geminiApiKey: secret, theme: "haunted", persona: "student", darshan_kgraph_consent: ["gemini"], darshan_kgraph_past_enabled: true });
  const session = area({ [pauseKey("darshan")]: [42], [TAB_HISTORY_KEY]: [{ tabId: 1, root: "https://en.wikipedia.org", at: 1 }], [EXTENSION_TABS_KEY]: [9] });
  let archive = true;
  const deps = (confirmed, over = {}) => ({
    confirmed,
    clearSessions: () => store.clearAll(),
    deleteArchive: async () => { archive = false; },
    sessionArea: session,
    announce: () => { announced += 1; },
    ...over,
  });
  let announced = 0;
  return { store, local, session, secret, deps, archive: () => archive, announced: () => announced };
}

// 1. Tickbox not selected: nothing is deleted.
{
  const t = await setup();
  const r = await deleteAllMemory(t.deps(false));
  assert.equal(r.done, false);
  assert.match(r.notice, /Nothing was deleted/);
  assert.equal((await t.store.listSessions()).length, 1);
  assert.equal(t.archive(), true);
  assert.ok(TAB_HISTORY_KEY in t.session.m);
  assert.equal(t.announced(), 0, "open side panels are not told anything");
  t.store.close();
  console.log("  PASS: with the tickbox not selected nothing is deleted.");
}

// 2. Tickbox selected without OPFS: conversations and tab list gone; OPFS archive, keys, vault key, settings and pause state kept.
{
  const t = await setup();
  const r = await deleteAllMemory(t.deps(true));
  assert.equal(r.done, true, r.notice);
  assert.deepEqual(await t.store.listSessions(), [], "conversations are gone");
  assert.equal(t.archive(), true, "OPFS archive is kept when not selected");
  assert.ok(!(TAB_HISTORY_KEY in t.session.m) && !(EXTENSION_TABS_KEY in t.session.m), "the tab list is gone");
  assert.match(r.notice, /The archive of deleted sessions \(OPFS\), API keys/);
  t.store.close();
  console.log("  PASS: with OPFS tickbox unselected, the OPFS archive is kept.");
}

// 2b. Tickbox selected with OPFS: conversations, archive and tab list gone; keys, vault key, settings and pause state kept.
{
  const t = await setup();
  const settingsBefore = JSON.stringify(t.local.m);
  const r = await deleteAllMemory(t.deps(true, { includeArchive: true }));
  assert.equal(r.done, true, r.notice);
  assert.deepEqual(await t.store.listSessions(), [], "conversations are gone");
  assert.equal(await t.store.loadOntology("s1"), null, "and their ontologies");
  assert.equal(t.archive(), false, "the archive is gone");
  assert.ok(!(TAB_HISTORY_KEY in t.session.m) && !(EXTENSION_TABS_KEY in t.session.m), "the tab list is gone");
  assert.deepEqual(t.session.m[pauseKey("darshan")], [42], "the pause state is kept");
  assert.equal(JSON.stringify(t.local.m), settingsBefore, "API keys and settings are kept");
  assert.equal(await decryptString(t.local.m.geminiApiKey), "sk-SECRET-KEY", "the vault key is kept, so the API key still decrypts");
  const vaultRows = await new Promise((resolve, reject) => {
    const r = globalThis.indexedDB.open(VAULT_DB_NAME);
    r.onsuccess = () => {
      const db = r.result;
      const req = db.transaction([...db.objectStoreNames], "readonly").objectStore(db.objectStoreNames[0]).count();
      req.onsuccess = () => (db.close(), resolve(req.result));
      req.onerror = () => reject(req.error);
    };
    r.onerror = () => reject(r.error);
  });
  assert.equal(vaultRows, 1, "the vault still holds its key (checked in IndexedDB, not only the in-memory copy)");
  assert.equal(t.announced(), 1, "open side panels are told to clear their chat");
  assert.match(r.notice, /^Deleted: saved conversations[\s\S]*archive[\s\S]*recently active tabs[\s\S]*API keys, the key that decrypts them, every setting and the pause state/);
  t.store.close();
  console.log("  PASS: conversations, archive and tab list deleted; keys, vault key, settings and pause state kept.");
}

// 3. A part that fails is named, and the notice does not say everything was deleted.
{
  const t = await setup();
  const r = await deleteAllMemory(t.deps(true, { includeArchive: true, deleteArchive: async () => { throw new Error("The archive is open in another tab."); } }));
  assert.equal(r.done, false);
  assert.match(r.notice, /^Not everything was deleted\. Could not delete the archive of deleted sessions: The archive is open in another tab\./);
  assert.ok(!/^Deleted:/.test(r.notice));
  assert.deepEqual(await t.store.listSessions(), [], "the other parts still went");
  t.store.close();
  console.log("  PASS: a failed part is named and the notice is honest.");
}

// 4. Sizes: exact, estimate, not available (never zero), and no database is created by measuring.
{
  const fresh = new IDBFactory();
  assert.equal(await idbRowsBytes(fresh, "darshan_sessions"), 0, "a missing database counts as 0");
  const dbs = await fresh.databases();
  assert.ok(!dbs.some((d) => d.name === "darshan_sessions"), "measuring does not create the database");
  const t = await setup();
  const report = await measureMemory({
    idb: globalThis.indexedDB,
    local: t.local,
    session: t.session,
    opfsRoot: async () => null,
    estimate: async () => ({ usage: 12345, usageDetails: { indexedDB: 9000, fileSystem: 3000 } }),
  });
  const by = Object.fromEntries(report.stores.map((s) => [s.id, s]));
  assert.ok(by.sessions.bytes > 0 && by.sessions.kind === "estimate");
  assert.equal(by.vault, undefined, "vault key is not listed explicitly");
  assert.equal(by.local, undefined, "chrome.storage.local is not listed explicitly");
  assert.equal(by.miscellaneous.label, "Miscellaneous");
  assert.equal(by.miscellaneous.kind, "exact");
  assert.ok(by.miscellaneous.bytes > 0);
  assert.equal(by.session.kind, "exact");
  assert.deepEqual([by.archive.bytes, by.archive.kind], [3000, "estimate"], "without direct access, the browser's file-system figure is an estimate");
  assert.equal(report.totalKind, "estimate");
  assert.equal(report.browserUsage, 12345);
  const none = await measureMemory({ idb: null, local: null, session: null, opfsRoot: async () => null, estimate: async () => null });
  assert.ok(none.stores.every((s) => sizeText(s) === "not available"));
  assert.equal(VAULT_DB_NAME, "webmcp_darshan_secure_vault");
  t.store.close();
  console.log("  PASS: sizes are exact, estimated or not available, and measuring creates nothing.");
}

// 4b. Selective key decryption: only selected provider keys are decrypted.
{
  const { loadSettings, getConfiguredKeys } = await import("../extension/storage.ts");
  const geminiEnc = await encryptString("sk-gemini-selected");
  // Unselected keys use invalid ciphertext that would throw if decryptString were called on them.
  const localStore = area({
    provider: "gemini",
    geminiApiKey: geminiEnc,
    openaiApiKey: "enc:v1:invalid-should-not-decrypt",
    tavilyApiKey: "enc:v1:invalid-should-not-decrypt",
    jevApiKey: "enc:v1:invalid-should-not-decrypt",
    webSearchEnabled: false,
    webSearchProvider: "tavily",
    decisionProvider: "none",
  });
  globalThis.chrome = { storage: { local: localStore } };
  const selected = await loadSettings();
  assert.equal(selected.geminiApiKey, "sk-gemini-selected");
  assert.equal(selected.openaiApiKey, "");
  assert.equal(selected.tavilyApiKey, "");
  assert.equal(selected.jevApiKey, "");
  const none = await loadSettings({ decrypt: "none" });
  assert.equal(none.geminiApiKey, "");
  const configured = await getConfiguredKeys();
  assert.ok(configured.has("geminiApiKey") && configured.has("openaiApiKey") && configured.has("tavilyApiKey"));
  console.log("  PASS: loadSettings only decrypts keys selected for use.");
}

// 5. Page and text.
{
  const html = readFileSync("extension/options.html", "utf8");
  assert.deepEqual([...html.matchAll(/data-page-tab="([^"]+)"/g)].map((m) => m[1]), ["Settings", "Sessions", "Graph", "Session view", "Archive", "Memory", "Help"]);
  assert.match(html, /<input type="checkbox" id="memoryIncludeOpfs" autocomplete="off" \/>/, "the OPFS tickbox is not selected by default");
  assert.match(html, /<input type="checkbox" id="memoryConfirm" autocomplete="off" \/>/, "the tickbox is not selected by default");
  assert.match(html, /<button type="button" id="memoryDeleteBtn" disabled>Delete all conversations and memory<\/button>/);
  for (const p of ["README.md", "docs/kgraph-data.mdx", "PRIVACY.md", "extension/privacy.html"]) {
    const t = readFileSync(p, "utf8");
    assert.ok(t.includes("Memory") && t.includes("Delete all conversations and memory"), `${p} names the Memory tab and the button`);
    assert.match(t, /keeps the API keys/, `${p} says what it keeps`);
  }
  console.log("  PASS: sixth tab, guarded button, and the text in README, docs and privacy.");
}

console.log("\nALL MEMORY TAB TESTS PASSED!");
