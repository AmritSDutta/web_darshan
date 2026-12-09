import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { createSessionStore } from "../extension/darshan_kgraph/store/session-store.ts";
import { createTurnRecorder } from "../extension/darshan_kgraph/store/turn-recorder.ts";
import { RunController } from "../extension/darshan_kgraph/options/run-controller.ts";
import { KgraphStepError } from "../extension/darshan_kgraph/core/errors.ts";
import { needsConsent, withConsent, consentMessage } from "../extension/darshan_kgraph/options/consent.ts";
import { formatUsage, nextSelection, sessionRow } from "../extension/darshan_kgraph/options/format.ts";
import { emptyRecord } from "../extension/darshan_kgraph/core/record.ts";

globalThis.IDBKeyRange = IDBKeyRange;
console.log("Running Sessions and run controller tests...\n");

const PROMPTS = {
  ontology: readFileSync("extension/prompts/ontology.md", "utf8"),
  learningPath: readFileSync("extension/prompts/learning-path.md", "utf8"),
};
let clock = 1000;
const now = () => (clock += 10);
const LONG = "Please explain photosynthesis and chlorophyll in a leaf, and how glucose is made from light. ".repeat(9);

const ONTOLOGY = JSON.stringify({ mainTopic: "Photosynthesis", topics: [
  { label: "Photosynthesis", definition: "d", origin: "session" },
  { label: "Chlorophyll", definition: "d", origin: "session" },
  { label: "Glucose", definition: "d", origin: "session" },
], relations: [] });
const PATH = JSON.stringify({ statuses: [{ topic: "Chlorophyll", status: "covered" }, { topic: "Glucose", status: "cover_next" }], steps: [{ from: "Chlorophyll", to: "Glucose" }] });

async function setup() {
  const store = await createSessionStore(new IDBFactory(), now);
  await store.appendTurn({ sessionId: "a", userPrompt: LONG, agentMessage: "Photosynthesis happens in chlorophyll." });
  await store.appendTurn({ sessionId: "b", userPrompt: LONG.replace("leaf", "tree"), agentMessage: "ok" });
  return store;
}
function runtime(handlers = {}) {
  const calls = [];
  return {
    calls, now, makeId: () => "id",
    async generate(req) {
      calls.push(req);
      const isOntology = req.system.includes("concept map");
      const h = handlers[isOntology ? "ontology" : "path"];
      if (h) return h(req);
      return { text: isOntology ? ONTOLOGY : PATH, usage: { inputTokens: 10, outputTokens: 5 } };
    },
  };
}
const controllerFor = (store, rt, extra = {}) => new RunController({ store, createRuntime: async () => rt, prompts: PROMPTS, ...extra });

// 1. Reader.
{
  const store = await setup();
  await store.appendTurn({ sessionId: "a", userPrompt: "  ", agentMessage: "second answer" });
  const s = await store.readSession("a");
  assert.deepEqual(s.sources.messages.map((m) => m.sender), ["user", "assistant", "assistant"], "turn order, empty prompt skipped");
  assert.equal(s.sources.sessionId, "a");
  assert.equal(await store.readSession("nope"), null);
  const before = JSON.stringify(await store.listSessions());
  await store.readSession("a");
  assert.equal(JSON.stringify(await store.listSessions()), before, "reading changes nothing");
  console.log("  PASS: reader returns ordered messages, null for unknown id, changes nothing.");
}

// 2. Results store.
{
  const store = await setup();
  const rec = { ...emptyRecord("a", 1), topics: [{ id: "x", label: "X", definition: "", origin: "session" }] };
  assert.equal(await store.saveRun("a", { record: rec, usage: { ontology: { calls: 1, tokens: null } } }, 5), true);
  assert.equal(await store.saveRun("gone", { record: { ...rec, sessionId: "gone" } }), false, "unknown session is dropped");
  assert.equal(await store.loadOntology("gone"), null);
  assert.deepEqual([...(await store.listOntologyReady())], ["a"]);
  await assert.rejects(store.saveRun("a", { record: { ...rec, version: 2 } }), /not saved/);
  assert.equal((await store.loadOntology("a")).ok, true, "a bad record does not replace the saved one");
  await store.saveRun("a", { usage: { path: { calls: 2, tokens: null } } }, 6);
  const u = await store.loadUsage("a");
  assert.equal(u.ontology.calls, 1);
  assert.equal(u.path.calls, 2, "usage merges per step");
  await store.deleteSession("a");
  assert.equal(await store.loadOntology("a"), null);
  assert.equal(await store.loadUsage("a"), null, "deleting a session deletes its results");
  console.log("  PASS: results save under their own session, drop for deleted sessions, delete with the session.");
}

// 3. Happy run: both steps, saved, usage per step.
{
  const store = await setup();
  const c = controllerFor(store, runtime());
  const phases = [];
  c.subscribe((s) => phases.push(s.phase));
  const end = await c.start("a", { readChat: false });
  assert.deepEqual([...new Set(phases)], ["ontology", "path", "done"]);
  assert.equal(end.phase, "done");
  const saved = (await store.loadOntology("a")).record;
  assert.equal(saved.path.steps.length, 1);
  assert.equal(saved.topics.find((t) => t.id === "chlorophyll").status, "covered");
  assert.equal(end.usage.ontology.tokens.total, 15);
  assert.equal((await store.loadUsage("a")).path.calls, 1);
  assert.equal(await store.loadOntology("b"), null, "other sessions are untouched");
  console.log("  PASS: Update runs both steps and saves results by step.");
}

// 4. Not found, missing key, short session.
{
  const store = await setup();
  let created = 0;
  const c = controllerFor(store, runtime(), { createRuntime: async () => { created += 1; return runtime(); } });
  let end = await c.start("zzz", { readChat: false });
  assert.equal(end.phase, "failed");
  assert.equal(end.message, "Session not found.");
  assert.equal(created, 0, "no run starts for a missing session");

  const noKey = controllerFor(store, runtime(), { createRuntime: async () => { throw new KgraphStepError("The Google Gemini API key is missing. Add it in Settings, Language model."); } });
  end = await noKey.start("a", { readChat: false });
  assert.match(end.message, /API key is missing/);
  assert.equal(await store.loadOntology("a"), null);

  await store.appendTurn({ sessionId: "tiny", userPrompt: "hi", agentMessage: "yo" });
  const rt = runtime();
  end = await controllerFor(store, rt).start("tiny", { readChat: false });
  assert.equal(end.phase, "done");
  assert.match(end.message, /too little text/);
  assert.equal(rt.calls.length, 0, "short session calls no model");
  console.log("  PASS: Session not found, missing key and short session stop before any model call.");
}

// 5. Failures: ontology failure writes nothing; path failure keeps the ontology; retries.
{
  const store = await setup();
  let broken = true;
  const rt = runtime({ ontology: (req) => (broken ? { text: "nope" } : { text: ONTOLOGY }) });
  const c = controllerFor(store, rt);
  let end = await c.start("a", { readChat: false });
  assert.equal(end.phase, "failed");
  assert.equal(end.failedStep, "ontology");
  assert.equal(await store.loadOntology("a"), null, "failed step writes nothing");
  broken = false;
  const pathRt = runtime({ path: () => { throw new Error("provider said no"); } });
  const c2 = controllerFor(store, pathRt);
  end = await c2.start("a", { readChat: false });
  assert.equal(end.failedStep, "path");
  assert.match(end.message, /provider said no/);
  assert.equal((await store.loadOntology("a")).ok, true, "ontology kept when the path step fails");
  const retryRt = runtime();
  end = await controllerFor(store, retryRt).start("a", { readChat: false, from: "path" });
  assert.equal(end.phase, "done");
  assert.equal(retryRt.calls.length, 1, "Retry the learning path makes one call");
  assert.ok((await store.loadOntology("a")).record.path);
  console.log("  PASS: ontology failure writes nothing; path failure keeps the ontology; both retry.");
}

// 6. Cancel writes nothing; late runs for deleted sessions are dropped; one run at a time.
{
  const store = await setup();
  const hang = runtime({ ontology: (req) => new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))) });
  const c = controllerFor(store, hang);
  const p = c.start("a", { readChat: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(c.isRunning(), true);
  const second = await c.start("b", { readChat: false });
  assert.equal(second.sessionId, "a", "a second start is ignored while running");
  c.cancel();
  const end = await p;
  assert.equal(end.phase, "cancelled");
  assert.equal(await store.loadOntology("a"), null);

  let release;
  const slow = runtime({ ontology: () => new Promise((resolve) => { release = () => resolve({ text: ONTOLOGY }); }) });
  const c2 = controllerFor(store, slow);
  const p2 = c2.start("b", { readChat: false });
  await new Promise((r) => setTimeout(r, 10));
  await store.deleteSession("b");
  release();
  const end2 = await p2;
  assert.match(end2.message, /session was deleted/);
  assert.equal(await store.loadOntology("b"), null, "dropped result is not written");
  console.log("  PASS: cancel writes nothing, a run for a deleted session is dropped, one run at a time.");
}

// 7. The conversation is read at the moment Update is pressed.
{
  const store = await setup();
  const first = runtime();
  await controllerFor(store, first).start("a", { readChat: false });
  await store.appendTurn({ sessionId: "a", userPrompt: "A brand new question about stomata and guard cells in the leaf surface", agentMessage: "Stomata open and close." });
  const second = runtime();
  await controllerFor(store, second).start("a", { readChat: false });
  assert.ok(!first.calls[0].prompt.includes("stomata"));
  assert.ok(second.calls[0].prompt.includes("stomata"), "a conversation held after the first run is included");
  console.log("  PASS: each run reads the session when started.");
}

// 8. Helpers.
{
  assert.equal(needsConsent("gemini", []), true);
  assert.equal(needsConsent("gemini", withConsent("gemini", [])), false);
  assert.deepEqual(withConsent("gemini", ["gemini"]), ["gemini"]);
  assert.match(consentMessage("Google Gemini"), /sends this session's conversation to Google Gemini/);
  assert.equal(formatUsage(undefined), "not used");
  assert.equal(formatUsage({ calls: 2, tokens: null }), "2 calls, not reported");
  assert.equal(formatUsage({ calls: 1, tokens: { input: 3, output: 4, total: 7 } }), "1 call, 3 in / 4 out tokens");
  const row = sessionRow({ sessionId: "s", title: "", createdAt: 0, updatedAt: 0, turnCount: 1 }, true, "en-US");
  assert.equal(row.title, "(no title)");
  assert.match(row.meta, /^1 turn, updated /);
  let saved = 0;
  const rec = createTurnRecorder({ getStore: async () => ({ appendTurn: async () => {} }), isEnabled: () => true, onSaved: () => { saved += 1; } });
  await rec.record("q", "a");
  assert.equal(saved, 1);
  console.log("  PASS: consent, usage text, row text and the save notification.");
}

// Sessions tab selection: a click selects, a second click deselects, nothing changes while an action runs.
{
  assert.deepEqual(nextSelection(null, "a", false), { selectedId: "a" });
  assert.deepEqual(nextSelection("a", "b", false), { selectedId: "b" });
  assert.deepEqual(nextSelection("a", "a", false), { selectedId: null }, "a second click on the selected session deselects it");
  assert.equal(nextSelection("a", "b", true), null, "no change while Update, Suggest questions or Delete runs");
  assert.equal(nextSelection("a", "a", true), null);
  console.log("  PASS: session selection toggles on a second click and is locked while an action runs.");
}

console.log("\nALL SESSIONS AND RUN TESTS PASSED!");
