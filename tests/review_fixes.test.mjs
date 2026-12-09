import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { ArchiveClient } from "../extension/darshan_kgraph/archive/client.ts";
import { createArchiveService } from "../extension/darshan_kgraph/archive/service.ts";
import * as A from "../extension/darshan_kgraph/archive/store.ts";
import { findWriteClause } from "../extension/darshan_kgraph/relate/readonly.ts";
import { OntologyMirror } from "../extension/darshan_kgraph/relate/mirror.ts";
import { executeKgraphTool, QUERY_TOOL } from "../extension/darshan_kgraph/tools/index.ts";
import { clip, cutAt, wellFormed } from "../extension/darshan_kgraph/core/text.ts";
import { validateRecord } from "../extension/darshan_kgraph/core/record.ts";
import { buildProfile, validateProfile } from "../extension/darshan_kgraph/core/profile.ts";
import { makeTitle } from "../extension/darshan_kgraph/store/session-store.ts";
import { shortLabel } from "../extension/darshan_kgraph/view/renderers/svg.ts";

console.log("Running review fix tests (REVIEW-3-0-0)...\n");

const WASM = readFileSync("node_modules/@relate/relate-wasm/relate_bg.wasm");
const relate = await import("../node_modules/@relate/relate-wasm/relate.js");
relate.initSync({ module: WASM });
const mem = () => new relate.RelateDb();
const hasLoneSurrogate = (s) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
const topic = (label, extra = {}) => ({ id: label.toLowerCase().replace(/\s+/g, "-"), label, definition: "d", origin: "session", ...extra });
const record = (sid, topics) => ({ version: 1, sessionId: sid, topics, relations: [], createdAt: 1, updatedAt: 2 });

// Finding 1: a request made while the worker is closing waits for the close and starts a fresh worker.
{
  const db = mem();
  const svc = createArchiveService({ open: async () => ({ execute: (q, p) => db.execute(q, p) }), scratch: mem });
  const workers = [];
  // A stand-in worker that answers messages in order, a little later, as the real one does.
  const createWorker = () => {
    const w = { terminated: false, onmessage: null, onerror: null,
      postMessage(m) { if (w.terminated) return; svc.handle(m.req).then((reply) => setTimeout(() => { if (!w.terminated) w.onmessage?.({ data: { id: m.id, reply } }); }, 15)); },
      terminate() { w.terminated = true; } };
    workers.push(w);
    return w;
  };
  const client = new ArchiveClient({ createWorker, storeExists: async () => true, removeStore: async () => {}, idleMs: 20 });
  await client.write([{ profile: { version: 1, sessionId: "a", title: "A", writtenAt: 1, topWords: ["w"] }, record: record("a", [topic("Alpha")]), archivedAt: 1 }]);
  // Wait until the idle close has been posted but not yet answered, then delete-and-archive again.
  await new Promise((r) => setTimeout(r, 25));
  await client.write([{ profile: { version: 1, sessionId: "b", title: "B", writtenAt: 1, topWords: ["w"] }, record: record("b", [topic("Beta")]), archivedAt: 1 }]);
  assert.equal(A.countSessions(db), 2, "the second write landed instead of failing with 'The archive worker stopped.'");
  assert.equal(workers.length, 2, "it waited for the close and started a fresh worker");
  await client.shutdown();
  await client.deleteStore();
  console.log("  PASS: Finding 1: a write during the idle close is queued behind it, not lost.");
}

// Finding 3: INSERT is refused by the scan, and the second line of defence still holds.
{
  assert.equal(findWriteClause("INSERT (n:Term {id:'x'})"), "INSERT");
  assert.equal(findWriteClause("MATCH (n) WHERE n.label = 'insert here' RETURN n"), null, "the word inside a string does not count");
  const mirror = new OntologyMirror(async (g) => {
    const r = await import(`../node_modules/@relate/relate-wasm/relate.js?review=${g}`);
    r.initSync({ module: WASM });
    return { createDb: () => new r.RelateDb(), isWasmTrap: () => false };
  });
  const out = await executeKgraphTool(QUERY_TOOL, { query: "INSERT (n:Term {id:'x'})" }, { getSession: async () => ({ sessionId: "s", title: "t", record: record("s", [topic("Alpha")]) }), mirror });
  assert.deepEqual(out, { error: "This tool is read-only: the query contains INSERT." });
  mirror.dispose();
  console.log("  PASS: Finding 3: INSERT is a write clause.");
}

// Finding 4: no lone surrogate is produced by cutting text, and none survives validation.
{
  const emoji = "😀";
  assert.equal(wellFormed("a\uD83Db"), "a\uFFFDb");
  assert.equal(wellFormed("ok 😀"), "ok 😀", "pairs are untouched");
  assert.equal(cutAt("ab😀", 3), "ab", "never ends in the first half of a pair");
  const title = makeTitle("x".repeat(78) + emoji + " more words");
  assert.ok(!hasLoneSurrogate(title), "session titles do not split emoji");
  assert.ok(!hasLoneSurrogate(clip("y".repeat(78) + emoji + "z", 80)));
  assert.ok(!hasLoneSurrogate(shortLabel("w".repeat(22) + emoji + "x")));
  const dirty = record("s\uD83D", [topic("Lone \uD83D here"), topic("Other")]);
  dirty.relations = [{ id: `lone-\uD83D-here|USES|other`, from: "lone-\uD83D-here", to: "other", type: "USES", origin: "session", evidence: "e\uDE00" }];
  dirty.mainTopic = "lone-\uD83D-here";
  const checked = validateRecord(dirty);
  assert.equal(checked.ok, true, "ids and references are cleaned the same way, so they still match");
  assert.ok(!hasLoneSurrogate(JSON.stringify(checked.record)));
  const p = validateProfile({ version: 1, sessionId: "s", title: "t\uD83D", writtenAt: 1, topWords: ["w\uDE00"] }, "s");
  assert.ok(!hasLoneSurrogate(JSON.stringify(p)));
  assert.ok(!hasLoneSurrogate(buildProfile({ sessionId: "s", title: "x\uD83D", record: null, messages: [], now: 1 }).title));

  // On the real engine: archiving the cleaned record and profile works.
  const db = mem();
  const sid = checked.record.sessionId;
  A.writeSession(db, { profile: buildProfile({ sessionId: sid, title, record: checked.record, messages: [], now: 1 }), record: checked.record, archivedAt: 1 });
  assert.equal(A.countSessions(db), 1);
  assert.ok(A.loadRecord(db, sid).ok);
  console.log("  PASS: Finding 4: titles, labels and records never carry a lone surrogate; archiving them works.");
}

// Finding 2: the privacy text matches what leaves the device.
{
  for (const p of ["PRIVACY.md", "extension/privacy.html"]) {
    const t = readFileSync(p, "utf8");
    assert.ok(!t.includes("no conversation text is sent."), `${p}: the inexact claim is gone`);
    assert.match(t, /a session's title is the start of its first prompt/);
    for (const row of ["A saved session's conversation", "A short search query for each chosen topic the language model asks reading for", "A summary of the current chat session's ontology", "For up to 5 similar sessions"]) {
      assert.ok(t.includes(row), `${p}: "What leaves your device" lists: ${row}`);
    }
  }
  console.log("  PASS: Finding 2: the privacy tables list every 3.0.0 data flow, and the title note is exact.");
}

console.log("\nALL REVIEW FIX TESTS PASSED!");
