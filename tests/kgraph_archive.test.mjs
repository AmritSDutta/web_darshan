import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { cypherLiteral, cypherMap, cypherString } from "../extension/darshan_kgraph/archive/cypher.ts";
import * as A from "../extension/darshan_kgraph/archive/store.ts";
import { createArchiveService, isLockedError } from "../extension/darshan_kgraph/archive/service.ts";
import { ArchiveClient, ArchiveLockedError, ArchiveTimeoutError } from "../extension/darshan_kgraph/archive/client.ts";
import { deleteWithArchive, clearWithArchive, clampRetention, DEFAULT_RETENTION_DAYS } from "../extension/darshan_kgraph/archive/flow.ts";
import { decodeUtf8 } from "../extension/darshan_kgraph/options/archive-section.ts";
import { createSessionStore } from "../extension/darshan_kgraph/store/session-store.ts";
import { archivedCandidates, createKgraphSidebar } from "../extension/darshan_kgraph/tools/session-context.ts";
import { PAST_TOOL } from "../extension/darshan_kgraph/tools/index.ts";

globalThis.IDBKeyRange = IDBKeyRange;
console.log("Running archive of deleted sessions tests...\n");

const WASM = readFileSync("node_modules/@relate/relate-wasm/relate_bg.wasm");
const relate = await import("../node_modules/@relate/relate-wasm/relate.js");
relate.initSync({ module: WASM });
const mem = () => new relate.RelateDb();

const topic = (label, origin = "session", extra = {}) => ({ id: label.toLowerCase().replace(/ /g, "-"), label, definition: `${label}: it's "quoted"\nand; semicolons`, origin, ...extra });
const record = (sid, extra = {}) => ({
  version: 1, sessionId: sid, mainTopic: "photosynthesis", createdAt: 1, updatedAt: 2,
  topics: [topic("Photosynthesis", "session", { status: "covered" }), topic("Chlorophyll"), topic("Atoms", "general", { status: "missed_prior", onPath: true })],
  relations: [{ id: "chlorophyll|PART_OF|photosynthesis", from: "chlorophyll", to: "photosynthesis", type: "PART_OF", origin: "session", evidence: "e1" }, { id: "atoms|RELATED_TO|chlorophyll", from: "atoms", to: "chlorophyll", type: "RELATED_TO", origin: "general", evidence: "e2" }],
  path: { steps: [{ from: "atoms", to: "chlorophyll" }], generatedAt: 3, readsChat: false },
  ...extra,
});
const profile = (sid, words = ["photosynthesis", "chlorophyll", "atoms"], writtenAt = 1000) => ({ version: 1, sessionId: sid, title: `Title ${sid}`, writtenAt, topWords: words });
const entry = (sid, archivedAt = 5000) => ({ profile: profile(sid), record: record(sid), archivedAt });

// 1. Literals.
{
  assert.equal(cypherString("it's a \\ path\nline\t"), "'it\\'s a \\\\ path\\nline\\t'");
  assert.equal(cypherLiteral([1, 2.5, true, null, "x"]), "[1, 2.5, true, null, 'x']");
  assert.equal(cypherMap({ a: 1, "odd key": "v", skip: null, gone: undefined }), "{a: 1, `odd key`: 'v'}");
  assert.throws(() => cypherLiteral(Number.NaN), /finite/);
  console.log("  PASS: literal strings, numbers, booleans, null, lists and maps.");
}

// 2. Store on the real engine.
{
  const db = mem();
  A.writeSession(db, entry("s'1", 5000));
  A.writeSession(db, entry("s2", 9000));
  assert.equal(A.countSessions(db), 2);
  const list = A.listSessions(db);
  assert.deepEqual(list.map((s) => s.sessionId), ["s2", "s'1"], "newest archived first");
  assert.equal(list[0].topicCount, 3);
  assert.deepEqual(A.loadRecord(db, "s'1").record, record("s'1"));
  assert.equal(A.loadRecord(db, "nope"), null);
  const rels = A.run(db, "MATCH (a:Term {sessionId: 's2'})-[r]->(b) RETURN type(r) AS t, r.sessionId AS s ORDER BY t");
  assert.deepEqual(rels.map((r) => r.t), ["IN_SESSION", "IN_SESSION", "IN_SESSION", "LEADS_TO", "PART_OF", "RELATED_TO"]);
  assert.ok(rels.filter((r) => r.t !== "IN_SESSION").every((r) => r.s === "s2"), "relations are tagged with sessionId");
  const keys = A.run(db, "MATCH (s:Session {sessionId: 's2'}) RETURN keys(s) AS k")[0].k;
  assert.deepEqual([...keys].sort(), ["archivedAt", "record", "rootAddress", "sessionId", "title", "topWords", "writtenAt"], "no embedding fields");
  A.writeSession(db, entry("s2", 9500));
  assert.equal(A.countSessions(db), 2, "writing again replaces");
  assert.equal(A.run(db, "MATCH (t:Term {sessionId: 's2'}) RETURN count(t) AS n")[0].n, 3);
  const pruned = A.pruneOlderThan(db, 6000);
  assert.deepEqual(pruned, { removed: 1, remaining: 1 });
  assert.equal(A.run(db, "MATCH (t:Term {sessionId: \"s'1\"}) RETURN count(t) AS n")[0].n, 0, "prune removes the session's topics too");
  assert.throws(() => A.writeSession(db, { ...entry("x"), profile: profile("y") }), /different sessions/);
  console.log("  PASS: write, list, load, replace and prune on the real engine; schema tagged, no embedding fields.");
}

// 2b. Cluster numbers on archived sessions: set in place, listed, kept on rewrite, never exported.
{
  const db = mem();
  A.writeSession(db, { ...entry("c1"), profile: { ...profile("c1"), cCluster: 4 } });
  A.writeSession(db, entry("c2"));
  assert.deepEqual(A.listSessions(db).map((s) => [s.sessionId, s.cCluster]).sort(), [["c1", 4], ["c2", undefined]]);
  assert.equal(A.setClusters(db, [{ sessionId: "c2", rootAddress: "", cCluster: 4 }, { sessionId: "nobody", rootAddress: "", cCluster: 1 }, { sessionId: "c1", rootAddress: "", cCluster: 0 }]), 1, "unknown sessions and invalid numbers are skipped");
  assert.deepEqual(A.listSessions(db).map((s) => s.cCluster), [4, 4]);
  const text = A.exportScript(db, new Date(0)).text;
  assert.ok(!text.includes("cCluster"), "cluster numbers are local to this archive and are not exported");
  const svc = createArchiveService({ open: async () => db, scratch: mem });
  assert.deepEqual(await svc.handle({ op: "setClusters", rows: [{ sessionId: "c1", rootAddress: "", cCluster: 2 }] }), { ok: true, result: 1 });
  assert.equal(A.listSessions(db).find((s) => s.sessionId === "c1").cCluster, 2);
  const cands = await archivedCandidates({ list: async () => A.listSessions(db), loadRecord: async () => null });
  assert.equal(cands.find((c) => c.profile.sessionId === "c1").profile.cCluster, 2, "past search sees archived cluster numbers");
  console.log("  PASS: archived cluster numbers are set, listed and used by past search, and left out of exports.");
}

// 3. Export and round trip.
{
  const db = mem();
  A.writeSession(db, entry("s'1", 5000));
  A.writeSession(db, entry("s2", 9000));
  const { text, sessions } = A.exportScript(db, new Date("2026-12-08T10:00:00Z"));
  assert.equal(sessions, 2);
  const lines = text.trimEnd().split("\n");
  assert.deepEqual(lines.slice(0, 4), ["// app: Web Darshan", "// format: darshan-kgraph-relatedb v1", "// date: 2026-12-08", "// sessions: 2"]);
  assert.ok(lines.slice(4).every((l) => l.endsWith(";") && !l.includes("$")), "one literal-only statement per line, no parameters");
  assert.equal(A.exportFileName(new Date("2026-12-08T10:00:00Z")), "darshan_kgraph_relatedb_2026-12-08.cypher");
  const fresh = mem();
  for (const l of lines.slice(4)) assert.equal(JSON.parse(fresh.execute(l.slice(0, -1), null)).error, null);
  for (const id of ["s'1", "s2"]) assert.deepEqual(A.loadRecord(fresh, id).record, A.loadRecord(db, id).record, "same ontologies");
  // Topics carry the four centralities, rounded to 4 decimals.
  const scores = A.run(fresh, "MATCH (t:Term {sessionId: 's2'}) RETURN t.cDegree AS d, t.cCloseness AS c, t.cBetweenness AS b, t.cProbeScore AS p");
  assert.ok(scores.length > 0 && scores.every((r) => [r.d, r.c, r.b, r.p].every((v) => typeof v === "number" && v >= 0 && Math.round(v * 1e4) / 1e4 === v)), "centralities are exported and rounded");
  assert.deepEqual(A.listSessions(fresh), A.listSessions(db), "same sessions and profiles");
  const empty = A.exportScript(mem(), new Date(0));
  assert.equal(empty.sessions, 0);
  console.log("  PASS: export header, literal statements, and a lossless round trip into an empty Relate.");
}

// 4. Import: outcomes, journal, rejections.
{
  const source = mem();
  A.writeSession(source, entry("a"));
  A.writeSession(source, entry("b"));
  const file = A.exportScript(source, new Date()).text;

  const target = mem();
  const bigger = record("b", { topics: [...record("b").topics, topic("Glucose")] });
  A.writeSession(target, { profile: profile("b", undefined, 1), record: bigger, archivedAt: 77 });
  let report = A.importScript(target, file, 123, mem());
  const by = Object.fromEntries(report.sessions.map((s) => [s.sessionId, s.outcome]));
  assert.deepEqual(by, { a: "added", b: "kept" }, "b is already in the archive, so it is kept");
  assert.equal(report.sessions.find((x) => x.sessionId === "b").reason, "the archive already holds this session");
  assert.equal(A.loadRecord(target, "b").record.topics.length, bigger.topics.length, "the archived copy of b is untouched");
  assert.equal(A.listSessions(target).find((s) => s.sessionId === "a").archivedAt, 123, "a new id gets the import time");
  assert.equal(A.run(target, "MATCH (j:ImportJournal) RETURN count(j) AS n")[0].n, 0, "the journal is removed after success");

  const t2 = mem();
  A.writeSession(t2, { profile: profile("a"), record: { ...record("a"), topics: record("a").topics.slice(0, 2), relations: [record("a").relations[0]], path: undefined }, archivedAt: 50 });
  report = A.importScript(t2, file, 200, mem());
  assert.equal(report.sessions.find((s) => s.sessionId === "a").outcome, "kept", "a match is kept, never merged");
  assert.equal(A.loadRecord(t2, "a").record.topics.length, 2, "nothing of the imported copy is written");
  assert.equal(A.listSessions(t2).find((s) => s.sessionId === "a").archivedAt, 50, "the kept session keeps its archive time");

  const t3 = mem();
  const full = record("a", { topics: Array.from({ length: 30 }, (_, i) => topic(`T${i}`)), relations: [], mainTopic: "t0", path: undefined });
  A.writeSession(t3, { profile: profile("a"), record: full, archivedAt: 1 });
  report = A.importScript(t3, file, 300, mem());
  assert.equal(report.sessions.find((s) => s.sessionId === "a").outcome, "kept", "a match is kept as it is");
  assert.deepEqual(A.loadRecord(t3, "a").record, JSON.parse(JSON.stringify(full)), "the existing session is untouched");

  const reject = (txt, re, label) => {
    const before = A.exportScript(target, new Date(0)).text;
    assert.throws(() => A.importScript(target, txt, 1, mem()), re, label);
    assert.equal(A.exportScript(target, new Date(0)).text, before, `${label}: nothing changed`);
  };
  reject(file.replace("darshan-kgraph-relatedb v1", "bassistant-relatedb v1"), /no "darshan-kgraph-relatedb v1" header/, "bAssistant file");
  reject("CREATE (:Session {sessionId: 'x'});", /header/, "no header");
  reject(file.replace(/\n(CREATE \(:Term[^\n]*)\n/, "\nCREATE (:Term {broken);\n"), /^ArchiveError: Statement \d+ failed: /, "bad statement");
  reject("// format: darshan-kgraph-relatedb v1\n", /no sessions/, "empty");
  reject(["// format: darshan-kgraph-relatedb v1", ...Array.from({ length: 201 }, (_, i) => `CREATE (:Session {sessionId: 'x${i}'});`)].join("\n"), /more than 200/, "too many");
  reject(file + "CREATE (:Session {sessionId: 'a', title: 'dup', writtenAt: 1, topWords: [], record: '{}'});\n", /session a more than once/, "duplicate");
  reject("// format: darshan-kgraph-relatedb v1\nCREATE (:Session {sessionId: 'z', title: 't', writtenAt: 1, topWords: ['w'], record: '{\"version\":2}'});", /Session z has an invalid ontology/, "bad ontology");
  reject("// format: darshan-kgraph-relatedb v1\nCREATE (:Session {sessionId: 'z', title: 7, writtenAt: 1, topWords: [], record: '{}'});", /Session z has an invalid profile/, "bad profile");
  reject(file + "CREATE (:Other {x: 1});\n", /not sessions or topics/, "stray label");
  reject(file + "CREATE (:Term {id: 'q', sessionId: 'nobody'});\n", /belong to no listed session/, "stray topic");
  reject(file.replace(/;\n(CREATE \(:Term)/, "\n$1"), /does not end with ";"/, "missing semicolon");

  // A failure while writing restores the previous copies at once.
  const t4 = mem();
  A.writeSession(t4, entry("c", 9)); // unrelated, so both sessions of the file are new and written
  const before = A.exportScript(t4, new Date(0)).text;
  let writes = 0;
  const flaky = { execute(q, p) { if (q.startsWith("CREATE (s:Session") && ++writes === 2) throw new Error("disk full"); return t4.execute(q, p); } };
  assert.throws(() => A.importScript(flaky, file, 9, mem()), /undone|disk full/);
  assert.equal(A.exportScript(t4, new Date(0)).text, before, "restored from the journal");
  assert.equal(A.run(t4, "MATCH (j:ImportJournal) RETURN count(j) AS n")[0].n, 0);

  // A cut-off import (journal left behind) is undone on the next open.
  const t5 = mem();
  A.writeSession(t5, entry("keep"));
  const keepBefore = A.exportScript(t5, new Date(0)).text;
  A.run(t5, "CREATE (j:ImportJournal $p)", { p: { startedAt: 1, entries: JSON.stringify([{ sessionId: "half", previous: null }, { sessionId: "keep", previous: entry("keep") }]) } });
  A.writeSession(t5, entry("half"));
  A.removeSession(t5, "keep");
  assert.equal(A.recoverJournal(t5), true);
  assert.equal(A.exportScript(t5, new Date(0)).text, keepBefore, "the half-done import is undone");
  assert.equal(A.recoverJournal(t5), false);
  console.log("  PASS: import outcomes, all-or-nothing rejections with reasons, journal restore and recovery.");
}

// 5. Worker service.
{
  const db = mem();
  let opens = 0;
  A.writeSession(db, entry("old"));
  A.run(db, "CREATE (j:ImportJournal $p)", { p: { startedAt: 1, entries: JSON.stringify([{ sessionId: "old", previous: null }]) } });
  const svc = createArchiveService({ open: async () => (opens++, db), scratch: mem });
  const [c1, w, c2] = await Promise.all([svc.handle({ op: "count" }), svc.handle({ op: "write", entries: [entry("n1")] }), svc.handle({ op: "count" })]);
  assert.deepEqual([c1.result, w.result, c2.result], [0, 1, 1], "one request at a time, in order; a journal left behind is undone on open");
  assert.equal(opens, 1);
  const imp = await svc.handle({ op: "import", text: "nope", now: 1 });
  assert.equal(imp.ok, false);
  assert.match(imp.error, /header/);
  const lockErr = Object.assign(new Error("storage locked: opfs://darshan_kgraph_v1"), { name: "RelateLocked" });
  assert.ok(isLockedError(lockErr));
  const locked = createArchiveService({ open: async () => { throw lockErr; }, scratch: mem });
  assert.deepEqual(await locked.handle({ op: "count" }), { ok: false, error: "The archive is open in another tab.", locked: true });
  assert.deepEqual(await svc.handle({ op: "close" }), { ok: true, result: true });
  console.log("  PASS: the worker service serialises requests, recovers on open and reports locks.");
}

// 6. Client: lazy start, idle close, timeout, lock retry, folder rules.
{
  const makeWorker = (svc, opts = {}) => {
    const w = { started: true, terminated: false, onmessage: null, onerror: null,
      postMessage(m) { if (opts.silent) return; svc.handle(m.req).then((reply) => setTimeout(() => w.onmessage?.({ data: { id: m.id, reply } }), opts.delay ?? 0)); },
      terminate() { w.terminated = true; } };
    return w;
  };
  let exists = false;
  let removed = 0;
  let created = [];
  const db = mem();
  // Each open gets a handle without free(), standing in for a fresh RelateDb.open() per worker start.
  const svc = createArchiveService({ open: async () => ({ execute: (q, p) => db.execute(q, p) }), scratch: mem });
  const client = new ArchiveClient({ createWorker: () => { const w = makeWorker(svc); created.push(w); return w; }, storeExists: async () => exists, removeStore: async () => { removed++; }, idleMs: 30, sleep: async () => {} });
  assert.equal(await client.count(), 0);
  assert.deepEqual(await client.list(), []);
  assert.deepEqual(await client.prune(1), { removed: 0, remaining: 0 });
  assert.equal(created.length, 0, "no worker while the store folder does not exist");
  await client.write([entry("w1", 10)]);
  exists = true;
  assert.equal(created.length, 1, "writing starts the worker");
  assert.equal(await client.count(), 1);
  assert.equal(client.isRunning(), true);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(client.isRunning(), false, "closed and terminated after the idle time");
  assert.ok(created[0].terminated);
  assert.deepEqual(await client.prune(100), { removed: 1, remaining: 0 });
  assert.equal(removed, 1, "a prune that empties the store deletes its folder");

  const slow = new ArchiveClient({ createWorker: () => makeWorker(svc, { silent: true }), storeExists: async () => true, removeStore: async () => {}, timeoutMs: 20 });
  await assert.rejects(slow.count(), (e) => e instanceof ArchiveTimeoutError);
  assert.equal(slow.isRunning(), false, "terminated at once after a timeout");

  let attempts = 0;
  const lockedSvc = { handle: async () => (attempts++, { ok: false, error: "locked", locked: true }) };
  const sleeps = [];
  const lockedClient = new ArchiveClient({ createWorker: () => makeWorker(lockedSvc), storeExists: async () => true, removeStore: async () => {}, lockRetries: 3, lockDelayMs: 2000, sleep: async (ms) => { sleeps.push(ms); } });
  await assert.rejects(lockedClient.count(), (e) => e instanceof ArchiveLockedError);
  assert.equal(attempts, 4, "first try plus three retries");
  assert.deepEqual(sleeps, [2000, 2000, 2000], "a few seconds apart");
  console.log("  PASS: client: no worker without a store, idle close, timeout, lock retries, empty folder removed.");
}

// 7. Delete and clear flows.
{
  const store = await createSessionStore(new IDBFactory(), () => 10);
  for (const id of ["a", "b", "plain"]) await store.appendTurn({ sessionId: id, userPrompt: `about photosynthesis ${id}`, agentMessage: "ok" });
  await store.saveRun("a", { record: record("a") });
  await store.saveRun("b", { record: record("b"), profile: profile("b") });
  const written = [];
  const archive = { write: async (e) => { written.push(...e); }, prune: async () => ({ removed: 2, remaining: 1 }) };

  let r = await deleteWithArchive("a", { store, archive, now: 500 });
  assert.equal(r.archived, true);
  assert.equal(written[0].record.sessionId, "a");
  assert.ok(written[0].profile.topWords.includes("photosynthesis"), "a missing profile is built from the ontology and the conversation");
  assert.equal(written[0].archivedAt, 500);
  assert.equal(await store.readSession("a"), null);

  r = await deleteWithArchive("plain", { store, archive });
  assert.equal(r.archived, false, "a session without an ontology is not archived");
  assert.equal(r.notice, "The session was deleted.");

  await store.appendTurn({ sessionId: "c", userPrompt: "q", agentMessage: "a" });
  await store.saveRun("c", { record: record("c") });
  const failing = { write: async () => { throw new Error("quota exceeded"); }, prune: async () => ({ removed: 0, remaining: 0 }) };
  r = await deleteWithArchive("c", { store, archive: failing });
  assert.equal(r.archived, false);
  assert.match(r.notice, /deleted but not archived: quota exceeded/, "a failed archive write does not block the delete");
  assert.equal(await store.readSession("c"), null);

  await store.appendTurn({ sessionId: "d", userPrompt: "q", agentMessage: "a" });
  await store.saveRun("d", { record: record("d") });
  r = await deleteWithArchive("d", { store, archive: { write: async () => { throw new ArchiveLockedError(); }, prune: archive.prune } });
  assert.match(r.notice, /not archived: the archive is open in another tab/);

  await store.appendTurn({ sessionId: "e", userPrompt: "q", agentMessage: "a" });
  let resolveWrite;
  const slowArchive = { write: () => new Promise((res) => (resolveWrite = res)), prune: archive.prune };
  const pending = deleteWithArchive("e", { store, archive: slowArchive });
  await new Promise((res) => setTimeout(res, 10));
  assert.equal(await store.saveRun("e", { record: record("e") }), false, "a late save while the delete runs is dropped");
  assert.ok(!(await store.listSessions()).some((s) => s.sessionId === "e"), "a session being deleted is not listed");
  resolveWrite?.();
  await pending;

  written.length = 0;
  const cutoffs = [];
  const res = await clearWithArchive({ store, archive: { write: async (e) => { written.push(...e); }, prune: async (c) => (cutoffs.push(c), { removed: 2, remaining: 1 }) }, retentionDays: 30, now: 40 * 86400000 });
  assert.deepEqual(written.map((e) => e.record.sessionId), ["b"], "Clear archives the sessions that have an ontology");
  assert.deepEqual(cutoffs, [10 * 86400000], "and removes archived sessions older than the retention");
  assert.match(res.notice, /1 session was kept in the archive\. 2 archived sessions older than 30 days were removed\./);
  assert.deepEqual(await store.listSessions(), []);
  assert.equal(clampRetention("x"), DEFAULT_RETENTION_DAYS);
  assert.equal(clampRetention(0), DEFAULT_RETENTION_DAYS);
  assert.equal(clampRetention(9999), 3650);
  console.log("  PASS: delete order (mark, read, archive, remove), notices, late saves dropped, Clear with retention.");
}

// 8. Archived sessions in past-session search.
{
  const db = mem();
  A.writeSession(db, { profile: profile("gone", ["photosynthesis", "chlorophyll", "glucose"]), record: record("gone"), archivedAt: 1 });
  const fakeArchive = { list: async () => A.listSessions(db), loadRecord: async (id) => A.loadRecord(db, id), exists: async () => true };
  const cands = await archivedCandidates(fakeArchive);
  assert.equal(cands[0].source, "archived");
  assert.equal((await cands[0].loadRecord()).sessionId, "gone");

  const store = await createSessionStore(new IDBFactory(), () => 1);
  await store.appendTurn({ sessionId: "now", userPrompt: "q", agentMessage: "a" });
  await store.saveRun("now", { profile: profile("now", ["photosynthesis", "chlorophyll", "glucose"]) });
  const settings = { enabled: false, threshold: 0.5 };
  const panel = createKgraphSidebar({ getStore: async () => store, currentSessionId: () => "now", loader: async () => { throw new Error("unused"); }, pastSettings: async () => settings, archived: () => archivedCandidates(fakeArchive), archiveExists: fakeArchive.exists });
  assert.equal(await panel.hasPast(), false, "with Session search off, an archive alone does not offer the tool");
  assert.match(await panel.run(PAST_TOOL, {}), /note: user prefers not to use old conversations\nmatches\[0\]/);
  settings.enabled = true;
  assert.equal(await panel.hasPast(), true);
  const out = await panel.run(PAST_TOOL, {});
  assert.match(out, /source: archived/);
  assert.ok(!out.includes("note:"));
  console.log("  PASS: archived sessions join past-session search only when Session search is on.");
}

// 9. Build, page and privacy.
{
  assert.ok(existsSync("extension/dist/archive-worker.js"));
  const worker = readFileSync("extension/dist/archive-worker.js", "utf8");
  assert.ok(!worker.includes("relatedb_execute") && worker.includes("./relate/relate.js"), "the worker loads the bundled engine at run time");
  assert.ok(worker.includes("opfs://"), "the worker opens the OPFS store");
  const html = readFileSync("extension/options.html", "utf8");
  for (const id of ["page-archive", "archiveCount", "archiveExportBtn", "archiveImportFile", "archiveImportResults", "archiveDeleteBtn", "archiveRetentionDays"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.equal(decodeUtf8(new Uint8Array([0xff, 0xfe, 0x00]).buffer), null, "invalid UTF-8 is refused");
  assert.equal(decodeUtf8(new TextEncoder().encode("é ✓").buffer), "é ✓");
  for (const page of ["extension/privacy.html", "PRIVACY.md"]) {
    const text = readFileSync(page, "utf8");
    assert.ok(text.includes("darshan_kgraph_v1"), `${page} discloses the archive store`);
  }
  console.log("  PASS: worker bundle, Archive tab markup, UTF-8 check and privacy disclosure.");
}

console.log("\nALL ARCHIVE TESTS PASSED!");
