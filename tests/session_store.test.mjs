import assert from "node:assert/strict";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { createSessionStore, makeTitle, DERIVED_KEY_PREFIXES } from "../extension/darshan_kgraph/store/session-store.ts";
import { createTurnRecorder } from "../extension/darshan_kgraph/store/turn-recorder.ts";
import { openSessionsDb, META_STORE, TURNS_STORE, SESSIONS_DB_NAME } from "../extension/darshan_kgraph/store/db.ts";

globalThis.IDBKeyRange = IDBKeyRange;
console.log("Running session store tests...\n");

let clock = 1000;
const now = () => (clock += 10);

// 1. Append, order, title, list newest first.
{
  const factory = new IDBFactory();
  const store = await createSessionStore(factory, now);
  await store.appendTurn({ sessionId: "a", userPrompt: "  What is\n a graph? ", agentMessage: "A set of nodes." });
  await store.appendTurn({ sessionId: "a", userPrompt: "And a tree?", agentMessage: "A connected graph without cycles." });
  await store.appendTurn({ sessionId: "b", userPrompt: "Hello", agentMessage: "Hi" });
  const list = await store.listSessions();
  assert.deepEqual(list.map((s) => s.sessionId), ["b", "a"], "newest first");
  const a = list.find((s) => s.sessionId === "a");
  assert.equal(a.turnCount, 2);
  assert.equal(a.title, "What is a graph?");
  assert.equal(makeTitle("x".repeat(200)).length, 80);
  store.close();
  console.log("  PASS: turns append in order; sessions list newest first with a title.");
}

// 2. Deleting a session removes its turns, meta and derived keys, and nothing else.
{
  const factory = new IDBFactory();
  const store = await createSessionStore(factory, now);
  await store.appendTurn({ sessionId: "a", userPrompt: "one", agentMessage: "1" });
  await store.appendTurn({ sessionId: "b", userPrompt: "two", agentMessage: "2" });
  const db = await openSessionsDb(factory);
  await new Promise((resolve) => {
    const tx = db.transaction(META_STORE, "readwrite");
    for (const p of DERIVED_KEY_PREFIXES) {
      tx.objectStore(META_STORE).put({ key: p + "a", value: {} });
      tx.objectStore(META_STORE).put({ key: p + "b", value: {} });
    }
    tx.oncomplete = resolve;
  });
  await store.deleteSession("a");
  const count = (name) => new Promise((resolve) => {
    const r = db.transaction(name).objectStore(name).getAllKeys();
    r.onsuccess = () => resolve(r.result);
  });
  assert.deepEqual(await count(TURNS_STORE), ["b:1"]);
  const metaKeys = await count(META_STORE);
  assert.ok(!metaKeys.some((k) => k.endsWith(":a")), "no key of session a remains");
  assert.ok(metaKeys.includes("session:b") && metaKeys.includes("darshan_kgraph_ontology:b"));
  db.close();
  await store.clearAll();
  assert.deepEqual(await store.listSessions(), []);
  store.close();
  console.log("  PASS: delete removes one session and its derived keys; clearAll empties both stores.");
}

// 3. Upgrade is additive: reopening keeps the data.
{
  const factory = new IDBFactory();
  const first = await createSessionStore(factory, now);
  await first.appendTurn({ sessionId: "a", userPrompt: "keep", agentMessage: "me" });
  first.close();
  const second = await createSessionStore(factory, now);
  assert.equal((await second.listSessions()).length, 1);
  second.close();
  assert.equal(SESSIONS_DB_NAME, "darshan_sessions");
  console.log("  PASS: reopening the database keeps records.");
}

// 4. Recorder: setting off writes nothing, reset starts a new session, errors never throw.
{
  const calls = [];
  let enabled = true;
  const errors = [];
  let n = 0;
  const rec = createTurnRecorder({
    getStore: async () => ({ appendTurn: async (t) => { calls.push(t); } }),
    isEnabled: () => enabled,
    onError: (m) => errors.push(m),
    makeId: () => `s${++n}`,
  });
  await rec.record("q1", "a1");
  await rec.record("q2", "a2");
  rec.reset();
  await rec.record("q3", "a3");
  assert.deepEqual(calls.map((c) => c.sessionId), ["s1", "s1", "s2"]);
  enabled = false;
  await rec.record("q4", "a4");
  assert.equal(calls.length, 3, "disabled setting writes nothing");
  enabled = true;
  const failing = createTurnRecorder({
    getStore: async () => { throw new Error("quota"); },
    isEnabled: () => true,
    onError: (m) => errors.push(m),
  });
  await failing.record("q", "a");
  assert.match(errors[0], /Could not save this conversation: quota/);
  console.log("  PASS: recorder session ids, disabled setting, failure notice.");
}

console.log("\nALL SESSION STORE TESTS PASSED!");
