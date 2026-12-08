import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { runOntologyStep, buildTranscript, SHORT_SESSION_MESSAGE } from "../extension/darshan_kgraph/core/ontology.ts";
import { validateRecord, mergeRecords, emptyRecord } from "../extension/darshan_kgraph/core/record.ts";
import { UsageTracker } from "../extension/darshan_kgraph/core/usage.ts";
import { KgraphStepError } from "../extension/darshan_kgraph/core/errors.ts";
import { MAX_TOPICS, ONTOLOGY_CHAR_BUDGET } from "../extension/darshan_kgraph/core/limits.ts";
import { TEXT_LOADERS } from "../scripts/build.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
console.log("Running darshan_kgraph core tests...\n");

const PROMPTS = { ontology: readFileSync(join(ROOT, "extension/prompts/ontology.md"), "utf8") };
const msgs = (...pairs) => pairs.map(([sender, text]) => ({ sender, text }));
const CHAT = msgs(
  ["user", "Can you explain photosynthesis and how chlorophyll captures light in a leaf? I also wonder about glucose. ".repeat(4).trim()],
  ["assistant", "Photosynthesis converts light into glucose. Chlorophyll absorbs light in the chloroplast, which starts the process in the leaf. ".repeat(4).trim()],
);
const scripted = (replies, { usage } = {}) => {
  const calls = [];
  return {
    calls,
    now: () => 5000,
    makeId: () => "id",
    async generate(req) {
      calls.push(req);
      const text = typeof replies === "function" ? replies(req) : replies;
      return { text, ...(usage ? { usage } : {}) };
    },
  };
};
const run = (rt, { messages = CHAT, existing = null, signal = new AbortController().signal } = {}) =>
  runOntologyStep({ sources: { sessionId: "s1", messages }, existing, runtime: rt, prompts: PROMPTS, signal });

// 1. Short sessions never call a model.
{
  const rt = scripted("{}");
  const r = await run(rt, { messages: msgs(["user", "a".repeat(400)], ["assistant", "b".repeat(349)]) });
  assert.equal(r.status, "short");
  assert.equal(r.message, SHORT_SESSION_MESSAGE);
  assert.equal(rt.calls.length, 0);
  console.log("  PASS: short session (<750 chars) makes no model call.");
}

// 2. The model proposes, code verifies.
{
  const reply = "```json\n" + JSON.stringify({
    mainTopic: "Photosynthesis",
    topics: [
      { label: "Photosynthesis", definition: "How plants make food from light.", origin: "session" },
      { label: "Chlorophyll", definition: "The green pigment.", origin: "session" },
      { label: "Quantum Gravity", definition: "Invented.", origin: "session" },
      { label: "Light Energy", definition: "Background.", origin: "general" },
      { label: "Plate Tectonics", definition: "Unrelated.", origin: "general" },
    ],
    relations: [
      { from: "Chlorophyll", to: "Photosynthesis", type: "part of", origin: "session", evidence: "Chlorophyll starts the process." },
      { from: "Photosynthesis", to: "Light Energy", type: "REQUIRES", origin: "session", evidence: "Needs light." },
      { from: "Photosynthesis", to: "Photosynthesis", type: "USES", origin: "session", evidence: "self" },
      { from: "Chlorophyll", to: "Photosynthesis", type: "FRIENDS_WITH", origin: "session", evidence: "bad type" },
      { from: "Chlorophyll", to: "Quantum Gravity", type: "USES", origin: "session", evidence: "dropped end" },
      { from: "Plate Tectonics", to: "Light Energy", type: "USES", origin: "general", evidence: "general only" },
    ],
  }) + "\n```";
  const rt = scripted(reply, { usage: { inputTokens: 10, outputTokens: 5 } });
  const r = await run(rt);
  assert.equal(r.status, "ok");
  const ids = r.record.topics.map((t) => t.id).sort();
  assert.deepEqual(ids, ["chlorophyll", "light-energy", "photosynthesis"].sort(), "fabricated and unrelated general topics are dropped");
  assert.equal(r.record.mainTopic, "photosynthesis");
  const rel = Object.fromEntries(r.record.relations.map((x) => [x.id, x]));
  assert.equal(rel["chlorophyll|PART_OF|photosynthesis"].origin, "session");
  assert.equal(rel["photosynthesis|REQUIRES|light-energy"].origin, "general", "a relation with a general end is general");
  assert.equal(r.record.relations.length, 2, "self, bad type and dangling relations are dropped");
  assert.ok(validateRecord(r.record).ok);
  assert.deepEqual(r.usage, { calls: 1, tokens: { input: 10, output: 5, total: 15 } });
  assert.ok(r.notes.some((n) => /do not occur/.test(n)));
  // Untrusted conversation text is fenced as data in the user prompt, instructions stay in the system prompt.
  assert.match(rt.calls[0].prompt, /<<<[\s\S]*photosynthesis[\s\S]*>>>/i);
  assert.ok(!rt.calls[0].system.includes("{{"), "all placeholders are filled");
  console.log("  PASS: verification rules, relation origin, usage and prompt shape.");
}

// 3. Limits and rebuild: add and modify only.
{
  const many = Array.from({ length: 40 }, (_, i) => `concept${i}`);
  const chat = msgs(["user", `We covered ${many.join(", ")} in detail today and more besides, so there is plenty of text here to pass the short rule.`], ["assistant", "Yes, " + many.join(" and ")]);
  const reply = JSON.stringify({ topics: many.map((l) => ({ label: l, definition: "d", origin: "session" })), relations: [] });
  const r = await run(scripted(reply), { messages: chat });
  assert.equal(r.record.topics.length, MAX_TOPICS);
  assert.ok(r.notes.some((n) => n.includes("at most 30 topics")));

  const first = (await run(scripted(JSON.stringify({ mainTopic: "Photosynthesis", topics: [{ label: "Photosynthesis", definition: "old", origin: "session" }, { label: "Chlorophyll", definition: "pigment", origin: "session" }], relations: [] })))).record;
  first.topics[0].status = "covered";
  const second = await run(scripted(JSON.stringify({ topics: [{ label: "Glucose", definition: "sugar", origin: "session" }, { label: "Photosynthesis", definition: "new text", origin: "session" }], relations: [] })), { existing: first });
  const byId = Object.fromEntries(second.record.topics.map((t) => [t.id, t]));
  assert.ok(byId["chlorophyll"], "nothing is removed on rebuild");
  assert.equal(byId["photosynthesis"].definition, "new text", "existing topic is modified");
  assert.equal(byId["photosynthesis"].status, "covered", "status of the path step is kept");
  assert.ok(byId["glucose"], "new topic is added");
  assert.equal(second.record.mainTopic, "photosynthesis", "main topic kept when the rebuild gives none");
  console.log("  PASS: limits, add-and-modify-only rebuild.");
}

// 4. Budget keeps the newest part and says so.
{
  const filler = "alpha ".repeat(5000);
  const long = msgs(["user", "OLDEST " + filler], ["assistant", filler + " NEWEST photosynthesis"]);
  const t = buildTranscript({ sessionId: "s", messages: long });
  assert.equal(t.truncated, true);
  assert.ok(t.text.length <= ONTOLOGY_CHAR_BUDGET);
  assert.ok(t.text.includes("NEWEST") && !t.text.includes("OLDEST"));
  const rt = scripted(JSON.stringify({ topics: [{ label: "photosynthesis", definition: "d", origin: "session" }], relations: [] }));
  const r = await run(rt, { messages: long });
  assert.ok(r.notes.some((n) => /only the newest part/.test(n)));
  console.log("  PASS: budget keeps the newest part and notes it.");
}

// 5. Failures name the cause and write nothing; usage is never estimated.
{
  await assert.rejects(run(scripted("not json")), (e) => e instanceof KgraphStepError && /JSON/.test(e.message));
  await assert.rejects(run(scripted(JSON.stringify({ topics: [{ label: "Nothing here", definition: "", origin: "session" }], relations: [] }))), /could be verified/);
  const ac = new AbortController();
  ac.abort();
  const rt = scripted("{}");
  await assert.rejects(run(rt, { signal: ac.signal }));
  assert.equal(rt.calls.length, 0, "an aborted run makes no call");
  const u = new UsageTracker();
  u.add(undefined);
  assert.deepEqual(u.snapshot(), { calls: 1, tokens: null });
  console.log("  PASS: invalid output and cancellation fail cleanly; missing usage stays null.");
}

// 6. Record validation and merge.
{
  const good = emptyRecord("s", 1);
  assert.ok(validateRecord(good).ok);
  const bad = (patch) => validateRecord({ ...good, ...patch });
  assert.equal(bad({ version: 2 }).ok, false);
  assert.equal(bad({ topics: [{ id: "a", label: "A", definition: "", origin: "session" }], relations: [{ from: "a", to: "zz", type: "USES", origin: "session", evidence: "e" }] }).ok, false);
  assert.match(bad({ topics: Array.from({ length: 31 }, (_, i) => ({ id: `t${i}`, label: "x", definition: "", origin: "general" })) }).reason, /more than 30/);
  assert.equal(bad({ mainTopic: "nope" }).ok, false);
  const a = { ...good, topics: [{ id: "a", label: "A", definition: "da", origin: "session", status: "covered" }] };
  const b = { ...good, topics: [{ id: "b", label: "B", definition: "db", origin: "general" }, { id: "a", label: "A", definition: "", origin: "general" }] };
  const m = mergeRecords(a, b);
  assert.deepEqual(m.topics.map((t) => t.id), ["a", "b"]);
  assert.equal(m.topics[0].definition, "da", "empty text does not erase");
  assert.equal(m.topics[0].origin, "session");
  console.log("  PASS: validateRecord rejects bad records; merge removes nothing.");
}

// 7. The Markdown prompt is bundled as a string by the build.
{
  const out = await build({
    stdin: { contents: 'import { PROMPTS } from "./extension/darshan_kgraph/prompts.ts"; globalThis.__p = [PROMPTS.ontology, PROMPTS.learningPath];', resolveDir: ROOT, loader: "ts" },
    bundle: true, write: false, format: "esm", loader: TEXT_LOADERS, logLevel: "silent",
  });
  assert.ok(out.outputFiles[0].text.includes("You build a small concept map"));
  assert.ok(out.outputFiles[0].text.includes("You build a learning path"));
  console.log("  PASS: prompts/*.md are bundled as text.");
}

console.log("\nALL KGRAPH CORE TESTS PASSED!");
