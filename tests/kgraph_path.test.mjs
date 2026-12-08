import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { runPathStep } from "../extension/darshan_kgraph/core/path.ts";
import { summarizeOntology, NO_ONTOLOGY_TEXT } from "../extension/darshan_kgraph/core/summary.ts";
import { validateRecord } from "../extension/darshan_kgraph/core/record.ts";
import { KgraphStepError } from "../extension/darshan_kgraph/core/errors.ts";
import { MAX_TOPICS } from "../extension/darshan_kgraph/core/limits.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
console.log("Running darshan_kgraph learning path tests...\n");

const PROMPTS = { learningPath: readFileSync(join(ROOT, "extension/darshan_kgraph/prompts/learning-path.md"), "utf8") };
const topic = (label, origin = "session", extra = {}) => ({ id: label.toLowerCase().replace(/ /g, "-"), label, definition: `${label} def`, origin, ...extra });
const baseRecord = () => ({
  version: 1, sessionId: "s1", mainTopic: "photosynthesis",
  topics: [topic("Photosynthesis"), topic("Chlorophyll"), topic("Glucose"), topic("Light Energy", "general")],
  relations: [{ id: "chlorophyll|PART_OF|photosynthesis", from: "chlorophyll", to: "photosynthesis", type: "PART_OF", origin: "session", evidence: "e" }],
  createdAt: 1, updatedAt: 2,
});
const scripted = (reply, usage) => {
  const calls = [];
  return { calls, now: () => 9000, makeId: () => "id", async generate(req) { calls.push(req); return { text: JSON.stringify(reply), ...(usage ? { usage } : {}) }; } };
};
const run = (rt, record, opts = {}) => runPathStep({ record, runtime: rt, prompts: PROMPTS, signal: new AbortController().signal, ...opts });

// 1. Statuses, new topics and steps are verified by code.
{
  const rt = scripted({
    statuses: [
      { topic: "Photosynthesis", status: "covered" },
      { topic: "Chlorophyll", status: "covered" },
      { topic: "Light Energy", status: "covered" },
      { topic: "Glucose", status: "cover_next" },
      { topic: "Unknown Thing", status: "covered" },
    ],
    newTopics: [
      { label: "Atoms", definition: "Matter units.", status: "missed_prior" },
      { label: "Orphan Idea", definition: "Not in a step.", status: "cover_next" },
      { label: "Bad Status", definition: "x", status: "covered" },
    ],
    steps: [
      { from: "Atoms", to: "Chlorophyll" },
      { from: "Chlorophyll", to: "Photosynthesis" },
      { from: "Photosynthesis", to: "Glucose" },
      { from: "Glucose", to: "Atoms" },
      { from: "Photosynthesis", to: "Photosynthesis" },
      { from: "Photosynthesis", to: "Light Energy" },
    ],
  }, { inputTokens: 7, outputTokens: 3 });
  const r = await run(rt, baseRecord());
  const by = Object.fromEntries(r.record.topics.map((t) => [t.id, t]));
  assert.equal(by["photosynthesis"].status, "covered");
  assert.equal(by["light-energy"].status, undefined, "covered is refused for a general topic");
  assert.equal(by["glucose"].status, "cover_next");
  assert.equal(by["atoms"].origin, "general");
  assert.equal(by["atoms"].onPath, true, "path-added topics are flagged");
  assert.equal(by["atoms"].status, "missed_prior");
  assert.ok(!by["orphan-idea"] && !by["bad-status"], "unused or wrongly ranked new topics are dropped");
  const steps = r.record.path.steps.map((s) => `${s.from}>${s.to}`);
  assert.deepEqual(steps, ["atoms>chlorophyll", "chlorophyll>photosynthesis", "photosynthesis>glucose"], "ordered prerequisite first; loop, self-step and unranked end dropped");
  assert.equal(r.record.path.generatedAt, 9000);
  assert.equal(r.record.path.readsChat, false);
  assert.ok(validateRecord(r.record).ok);
  assert.deepEqual(r.usage, { calls: 1, tokens: { input: 7, output: 3, total: 10 } });
  assert.ok(!rt.calls[0].prompt.includes("<<<"), "chat is not sent unless asked");
  assert.ok(!rt.calls[0].system.includes("{{"));
  console.log("  PASS: statuses, new topics, step order, loops and usage.");
}

// 2. Reading the chat is optional.
{
  const rt = scripted({ statuses: [{ topic: "Photosynthesis", status: "covered" }], steps: [] });
  const sources = { sessionId: "s1", messages: [{ sender: "user", text: "tell me about photosynthesis in leaves" }] };
  const r = await run(rt, baseRecord(), { readChat: true, sources });
  assert.match(rt.calls[0].prompt, /<<<[\s\S]*tell me about photosynthesis[\s\S]*>>>/);
  assert.equal(r.record.path.readsChat, true);
  console.log("  PASS: conversation is sent only when requested.");
}

// 3. Rebuilds keep earlier steps and statuses, and respect limits.
{
  const first = (await run(scripted({ statuses: [{ topic: "Chlorophyll", status: "covered" }, { topic: "Photosynthesis", status: "covered" }], steps: [{ from: "Chlorophyll", to: "Photosynthesis" }] }), baseRecord())).record;
  const second = (await run(scripted({ statuses: [{ topic: "Glucose", status: "cover_next" }], steps: [{ from: "Photosynthesis", to: "Glucose" }, { from: "Photosynthesis", to: "Chlorophyll" }] }), first)).record;
  const steps = second.path.steps.map((s) => `${s.from}>${s.to}`);
  assert.deepEqual(steps, ["chlorophyll>photosynthesis", "photosynthesis>glucose"], "old step kept, reverse step refused");
  assert.equal(second.topics.find((t) => t.id === "chlorophyll").status, "covered");

  const full = baseRecord();
  full.topics = Array.from({ length: MAX_TOPICS }, (_, i) => topic(`T${i}`));
  full.mainTopic = "t0";
  full.relations = [];
  const r = await run(scripted({ statuses: [{ topic: "T0", status: "covered" }, { topic: "T1", status: "covered" }], newTopics: [{ label: "Extra", definition: "", status: "missed_prior" }], steps: [{ from: "T0", to: "T1" }, { from: "Extra", to: "T0" }] }), full);
  assert.equal(r.record.topics.length, MAX_TOPICS, "no room, so no new topic");
  assert.ok(r.notes.some((n) => n.includes("at most 30 topics")));
  console.log("  PASS: rebuild keeps earlier steps and statuses; topic limit holds.");
}

// 4. Failures name the cause.
{
  await assert.rejects(run(scripted({}), { ...baseRecord(), topics: [], relations: [], mainTopic: undefined }), (e) => e instanceof KgraphStepError && /Analyze the session first/.test(e.message));
  await assert.rejects(run(scripted({ statuses: [{ topic: "Nope", status: "covered" }], steps: [] }), baseRecord()), /no usable learning path/);
  await assert.rejects(run({ ...scripted({}), generate: async () => ({ text: "plain words" }) }, baseRecord()), /JSON/);
  const ac = new AbortController();
  ac.abort();
  const rt = scripted({});
  await assert.rejects(run(rt, baseRecord(), { signal: ac.signal }));
  assert.equal(rt.calls.length, 0);
  console.log("  PASS: missing ontology, empty proposal, bad JSON and cancellation fail cleanly.");
}

// 5. Summary.
{
  assert.equal(summarizeOntology(null), NO_ONTOLOGY_TEXT);
  const rec = (await run(scripted({ statuses: [{ topic: "Photosynthesis", status: "covered" }, { topic: "Glucose", status: "cover_next" }], steps: [{ from: "Photosynthesis", to: "Glucose" }] }), baseRecord())).record;
  const text = summarizeOntology(rec);
  assert.match(text, /^Main topic: Photosynthesis/);
  assert.match(text, /Covered: Photosynthesis/);
  assert.match(text, /Cover next: Glucose/);
  assert.match(text, /General knowledge topics: Light Energy/);
  assert.match(text, /Learning path: Photosynthesis -> Glucose/);
  assert.match(text, /Key relations: Chlorophyll PART_OF Photosynthesis/);
  assert.equal(summarizeOntology(rec), text, "deterministic");
  console.log("  PASS: summary text.");
}

console.log("\nALL KGRAPH PATH TESTS PASSED!");
