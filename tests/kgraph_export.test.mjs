import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { recordToJson, exportFileName, parseRecordFile, planImport, MAX_IMPORT_BYTES } from "../extension/darshan_kgraph/store/record-file.ts";
import { validateRecord } from "../extension/darshan_kgraph/core/record.ts";
import { createSessionStore } from "../extension/darshan_kgraph/store/session-store.ts";
import { usageLine } from "../extension/darshan_kgraph/options/format.ts";

globalThis.IDBKeyRange = IDBKeyRange;
console.log("Running ontology export and import tests...\n");

const topic = (label, origin = "session", extra = {}) => ({ id: label.toLowerCase().replace(/ /g, "-"), label, definition: `${label} def`, origin, ...extra });
const rel = (from, type, to) => ({ id: `${from}|${type}|${to}`, from, to, type, origin: "session", evidence: `${from} ${type} ${to}.` });
const rec = (sessionId, topics, relations = [], extra = {}) => ({ version: 1, sessionId, topics, relations, createdAt: 10, updatedAt: 20, ...extra });

// 1. Export: validated fields only, stable name.
{
  const r = rec("a", [topic("Photosynthesis", "session", { status: "covered" }), topic("Glucose")], [rel("photosynthesis", "CAUSES", "glucose")], { mainTopic: "photosynthesis" });
  const leaky = { ...r, apiKey: "SECRET", conversation: "the whole chat", topics: r.topics.map((t) => ({ ...t, geminiApiKey: "SECRET" })) };
  const json = recordToJson(leaky);
  assert.ok(!json.includes("SECRET") && !json.includes("the whole chat"), "only record fields are exported");
  const back = JSON.parse(json);
  assert.deepEqual(back, validateRecord(r).record, "the file holds exactly the validated record");
  assert.throws(() => recordToJson({ ...r, version: 2 }), /cannot be exported/);
  assert.equal(exportFileName("How does <b>Photosynthesis</b> work?", new Date("2026-12-08T10:00:00Z")), "darshan_kgraph_ontology_how-does-b-photosynthesis-b-work_2026-12-08.json");
  assert.equal(exportFileName("", new Date("2026-01-02T00:00:00Z")), "darshan_kgraph_ontology_session_2026-01-02.json");
  console.log("  PASS: export holds only the validated record and has a safe file name.");
}

// 2. Parse: size, JSON and record checks with a reason.
{
  const good = recordToJson(rec("a", [topic("A")]));
  assert.equal(parseRecordFile(good, good.length).ok, true);
  assert.match(parseRecordFile(good, MAX_IMPORT_BYTES + 1).reason, /larger than 2 MB/);
  assert.match(parseRecordFile("{nope", 5).reason, /not valid JSON/);
  assert.match(parseRecordFile(JSON.stringify({ version: 1 }), 20).reason, /not a valid ontology record: The record has no session id/);
  assert.match(parseRecordFile(JSON.stringify(rec("a", [topic("A")], [rel("a", "USES", "ghost")])), 200).reason, /points at a topic/);
  console.log("  PASS: oversize, invalid JSON and invalid records are rejected with the reason.");
}

// 3. Plan: merge into the target, nothing removed, retarget reported.
{
  const existing = rec("a", [topic("A", "session", { status: "covered" }), topic("B")], [rel("a", "USES", "b")], { path: { steps: [{ from: "b", to: "a" }], generatedAt: 5, readsChat: false } });
  const incoming = rec("other", [topic("A", "general"), topic("C")], [rel("a", "PART_OF", "c")]);
  const plan = planImport(incoming, "a", existing);
  assert.equal(plan.ok, true);
  assert.equal(plan.retargeted, true);
  assert.equal(plan.record.sessionId, "a");
  assert.deepEqual(plan.record.topics.map((t) => t.id).sort(), ["a", "b", "c"]);
  assert.equal(plan.record.topics.find((t) => t.id === "a").origin, "session", "a session topic stays a session topic");
  assert.equal(plan.record.topics.find((t) => t.id === "a").status, "covered", "status kept");
  assert.equal(plan.record.relations.length, 2, "relations added, none removed");
  assert.deepEqual(plan.record.path.steps, [{ from: "b", to: "a" }], "learning path kept");
  assert.equal(plan.addedTopics, 1);
  assert.equal(plan.addedRelations, 1);
  const fresh = planImport(rec("a", [topic("X")]), "a", null);
  assert.equal(fresh.retargeted, false);
  assert.equal(fresh.addedTopics, 1);
  const full = rec("a", Array.from({ length: 30 }, (_, i) => topic(`T${i}`)));
  const over = planImport(rec("z", [topic("Extra")]), "a", full);
  assert.equal(over.ok, false);
  assert.match(over.reason, /more than 30 topics/, "an import that would break the limits is refused");
  console.log("  PASS: import merges into the target session and removes nothing.");
}

// 4. Round trip through the store: export, import into another session, export again.
{
  const store = await createSessionStore(new IDBFactory(), () => 100);
  await store.appendTurn({ sessionId: "a", userPrompt: "p", agentMessage: "q" });
  await store.appendTurn({ sessionId: "b", userPrompt: "p", agentMessage: "q" });
  const r = rec("a", [topic("A"), topic("B", "general", { status: "missed_prior", onPath: true })], [rel("a", "REQUIRES", "b")]);
  await store.saveRun("a", { record: r });
  const file = recordToJson((await store.loadOntology("a")).record);
  const parsed = parseRecordFile(file, file.length);
  const plan = planImport(parsed.record, "b", null);
  assert.ok(await store.saveRun("b", { record: plan.record }));
  const b = (await store.loadOntology("b")).record;
  assert.equal(b.sessionId, "b");
  assert.deepEqual(b.topics, r.topics);
  assert.deepEqual(b.relations, r.relations);
  assert.equal((await store.loadOntology("a")).record.sessionId, "a", "the source session is untouched");
  console.log("  PASS: a record moves between sessions through Export and Import.");
}

// 5. Graph header usage line, and the options markup for the Graph tab polish.
{
  assert.equal(usageLine(null), "Tokens: no run recorded for this session yet.");
  assert.equal(usageLine({ ontology: { calls: 1, tokens: { input: 900, output: 300, total: 1200 } }, path: { calls: 1, tokens: null } }), "Tokens. Ontology: 1 call, 900 in / 300 out tokens. Learning path: 1 call, not reported.");
  const html = readFileSync("extension/options.html", "utf8");
  const frame = html.slice(html.indexOf('id="graphFrame"'), html.indexOf("<aside", html.indexOf('id="graphFrame"')));
  for (const id of ["graphHost", "graphZoomOut", "graphZoomReset", "graphZoomIn", "graphExpandBtn"]) assert.ok(frame.includes(`id="${id}"`), `${id} is inside the graph box`);
  const head = html.slice(html.indexOf('class="kg-head"'), html.indexOf('class="kg-toolbar"'));
  assert.ok(head.includes('id="graphUsage"') && !head.includes("graphExpandBtn"), "the header row holds the token usage");
  assert.ok(html.includes('id="exportOntologyBtn"') && html.includes('id="importOntologyFile"'));
  const css = readFileSync("extension/styles.css", "utf8");
  assert.match(css, /body\.options-body\[data-active-tab\]\s*\{\s*max-width:\s*none/, "every tab uses the full width");
  assert.match(css, /\.kg-frame\.kg-expanded\s*\{[^}]*position:\s*fixed/, "Expand enlarges only the graph box");
  console.log("  PASS: usage line, overlay controls, full-width tabs and Export / Import markup.");
}

console.log("\nALL EXPORT AND IMPORT TESTS PASSED!");
