import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { runAnnotateStep, applyAnnotations } from "../extension/darshan_kgraph/core/annotate.ts";
import { runQuestionsStep, verifyQuestions, verifyLinks, validateStudySet } from "../extension/darshan_kgraph/core/questions.ts";
import { validateRecord, mergeRecords } from "../extension/darshan_kgraph/core/record.ts";
import { createSessionStore } from "../extension/darshan_kgraph/store/session-store.ts";
import { RunController } from "../extension/darshan_kgraph/options/run-controller.ts";
import { createSearch } from "../extension/darshan_kgraph/runtime-factory.ts";
import { seedStatements } from "../extension/darshan_kgraph/relate/schema.ts";
import { OntologyMirror } from "../extension/darshan_kgraph/relate/mirror.ts";
import { usageLine } from "../extension/darshan_kgraph/options/format.ts";
import { searchConsentMessage } from "../extension/darshan_kgraph/options/consent.ts";

globalThis.IDBKeyRange = IDBKeyRange;
console.log("Running Annotate and Suggest questions tests...\n");

const PROMPTS = {
  ontology: readFileSync("extension/darshan_kgraph/prompts/ontology.md", "utf8"),
  learningPath: readFileSync("extension/darshan_kgraph/prompts/learning-path.md", "utf8"),
  annotate: readFileSync("extension/darshan_kgraph/prompts/annotate.md", "utf8"),
  questions: readFileSync("extension/darshan_kgraph/prompts/questions.md", "utf8"),
};
const topic = (label, origin = "session", extra = {}) => ({ id: label.toLowerCase().replace(/ /g, "-"), label, definition: `${label} def`, origin, ...extra });
const record = () => ({
  version: 1, sessionId: "s1", mainTopic: "photosynthesis", createdAt: 1, updatedAt: 2,
  topics: [topic("Photosynthesis", "session", { status: "covered" }), topic("Chlorophyll", "session", { status: "covered" }), topic("Glucose", "session", { status: "cover_next" }), topic("Atoms", "general", { status: "missed_prior" })],
  relations: [{ id: "chlorophyll|PART_OF|photosynthesis", from: "chlorophyll", to: "photosynthesis", type: "PART_OF", origin: "session", evidence: "e" }],
});
const scripted = (reply, extra = {}) => {
  const calls = [];
  return { calls, now: () => 900, makeId: () => "id", async generate(req) { calls.push(req); return { text: typeof reply === "function" ? reply(req) : JSON.stringify(reply), usage: { inputTokens: 4, outputTokens: 2 } }; }, ...extra };
};
const signal = () => new AbortController().signal;

// 1. Annotate: verification and limits.
{
  const rt = scripted({ annotations: [
    { topic: "Photosynthesis", details: ["It happens in chloroplasts.", "It releases oxygen.", "It is the base of most food chains.", "A fourth detail is dropped."] },
    { topic: "Chlorophyll", details: ["Chlorophyll def", "  ", "It reflects green light."] },
    { topic: "Glucose", details: ["Not picked, so dropped."] },
    { topic: "Unknown", details: ["x"] },
  ] });
  const r = await runAnnotateStep({ record: record(), topicIds: ["photosynthesis", "chlorophyll"], runtime: rt, prompts: PROMPTS, signal: signal() });
  const by = Object.fromEntries(r.record.topics.map((t) => [t.id, t]));
  assert.equal(by.photosynthesis.details.length, 3, "at most three details");
  assert.deepEqual(by.chlorophyll.details, ["It reflects green light."], "empty lines and repeats of the definition are dropped");
  assert.equal(by.glucose.details, undefined, "topics that were not picked are untouched");
  assert.equal(r.annotated, 2);
  assert.ok(r.notes.some((n) => /not in the selection/.test(n)));
  assert.deepEqual(r.usage, { calls: 1, tokens: { input: 4, output: 2, total: 6 } });
  assert.ok(validateRecord(r.record).ok);
  assert.match(rt.calls[0].prompt, /^Topics \(TOON\):\ntopics\[2\]\{label,origin,definition\}:/, "model input is TOON");
  assert.ok(!rt.calls[0].system.includes("{{"));
  const all = scripted({ annotations: [{ topic: "Atoms", details: ["Atoms make up matter."] }] });
  await runAnnotateStep({ record: record(), topicIds: [], runtime: all, prompts: PROMPTS, signal: signal() });
  assert.match(all.calls[0].prompt, /topics\[4\]/, "no picked topics means all topics");
  await assert.rejects(runAnnotateStep({ record: record(), topicIds: [], runtime: scripted({ annotations: [] }), prompts: PROMPTS, signal: signal() }), /no usable details/);
  await assert.rejects(runAnnotateStep({ record: { ...record(), topics: [], relations: [], mainTopic: undefined }, topicIds: [], runtime: scripted({}), prompts: PROMPTS, signal: signal() }), /Analyze the session first/);
  console.log("  PASS: Annotate adds up to three checked details per picked topic, from TOON input.");
}

// 2. Record: details are validated, merged and never erased by an empty list.
{
  const r = record();
  r.topics[0].details = ["a", "b"];
  assert.ok(validateRecord(r).ok);
  assert.equal(validateRecord({ ...r, topics: [{ ...r.topics[0], details: ["1", "2", "3", "4"] }, ...r.topics.slice(1)] }).ok, false);
  assert.equal(validateRecord({ ...r, topics: [{ ...r.topics[0], details: [5] }, ...r.topics.slice(1)] }).ok, false);
  const merged = mergeRecords(r, { ...record(), topics: [{ ...topic("Photosynthesis"), details: [] }] });
  assert.deepEqual(merged.topics[0].details, ["a", "b"], "an empty list does not erase details");
  const replaced = mergeRecords(r, { ...record(), topics: [{ ...topic("Photosynthesis"), details: ["c"] }] });
  assert.deepEqual(replaced.topics[0].details, ["c"]);
  assert.ok(applyAnnotations({}, r, new Set(), 5).record.topics[0].details, "no proposal keeps what is there");
  console.log("  PASS: details are validated and merged without loss.");
}

// 3. Questions: verification, links, replacement per topic.
{
  const rt = scripted({ questions: [
    { topic: "Atoms", question: "What is an atom made of?", answerHint: "Think of protons, neutrons, electrons." },
    { topic: "Atoms", question: "what is an atom made of?" },
    { topic: "Atoms", question: "Q2?" }, { topic: "Atoms", question: "Q3?" }, { topic: "Atoms", question: "Q4 is dropped?" },
    { topic: "Glucose", question: "Not selected." },
    { topic: "Atoms", question: "" },
  ] });
  const existing = { version: 1, sessionId: "s1", generatedAt: 1, questions: [{ topicId: "glucose", question: "Old glucose question" }, { topicId: "atoms", question: "Old atoms question" }], links: [] };
  const r = await runQuestionsStep({ record: record(), topicIds: ["atoms"], existing, runtime: rt, prompts: PROMPTS, signal: signal() });
  const atoms = r.study.questions.filter((q) => q.topicId === "atoms");
  assert.equal(atoms.length, 3, "at most three per topic; case-insensitive repeats dropped");
  assert.equal(atoms[0].answerHint, "Think of protons, neutrons, electrons.");
  assert.ok(r.study.questions.some((q) => q.question === "Old glucose question"), "questions of other topics are kept");
  assert.ok(!r.study.questions.some((q) => q.question === "Old atoms question"), "questions of the selected topics are replaced");
  assert.match(rt.calls[0].prompt, /topics\[1\]\{label,status,definition\}:\n  Atoms,missed_prior/, "model input is TOON with the status");
  assert.equal(r.study.links.length, 0, "reading links are off by default");
  assert.equal(rt.calls.length, 1);

  const noSearch = await runQuestionsStep({ record: record(), topicIds: ["atoms"], existing: null, runtime: scripted({ questions: [{ topic: "Atoms", question: "Why?" }] }), prompts: PROMPTS, signal: signal(), withLinks: true });
  assert.ok(noSearch.notes.some((n) => /web search is off/.test(n)));

  const searched = [];
  const withSearch = scripted({ questions: [{ topic: "Atoms", question: "Why?" }, { topic: "Glucose", question: "How?" }] }, {
    search: async (q) => {
      searched.push(q);
      if (q.startsWith("Glucose")) throw new Error("quota");
      return [{ title: "Atom", url: "https://example.org/atom" }, { title: "dup", url: "https://example.org/atom" }, { title: "http", url: "http://insecure.example/x" }, { title: "js", url: "javascript:alert(1)" }, { title: "B", url: "https://example.org/b" }, { title: "C", url: "https://example.org/c" }];
    },
  });
  const linked = await runQuestionsStep({ record: record(), topicIds: ["atoms", "glucose"], existing: null, runtime: withSearch, prompts: PROMPTS, signal: signal(), withLinks: true });
  assert.deepEqual([...searched].sort(), ["Atoms explained", "Glucose explained"], "only topic names are searched");
  assert.deepEqual(linked.study.links.map((l) => l.url), ["https://example.org/atom", "https://example.org/b"], "https only, no duplicates, two per topic");
  assert.ok(linked.notes.some((n) => /No reading links for "Glucose": quota/.test(n)), "a failed search is a note, not a failure");

  await assert.rejects(runQuestionsStep({ record: record(), topicIds: [], existing: null, runtime: scripted({}), prompts: PROMPTS, signal: signal() }), /Select at least one topic/);
  await assert.rejects(runQuestionsStep({ record: record(), topicIds: ["atoms"], existing: null, runtime: scripted({ questions: [] }), prompts: PROMPTS, signal: signal() }), /no usable study questions/);
  assert.equal(verifyQuestions({ questions: [{ topic: "Atoms", question: "x" }] }, record(), new Set(["glucose"])).length, 0);
  assert.deepEqual(verifyLinks("t", [{ title: "", url: "https://a.example/" }]), [{ topicId: "t", title: "https://a.example/", url: "https://a.example/" }]);
  assert.equal(validateStudySet({ ...existing, sessionId: "other" }, "s1"), null);
  assert.equal(validateStudySet({ ...existing, links: [{ topicId: "a", title: "t", url: "http://x" }] }, "s1").links.length, 0, "stored non-https links are dropped");
  console.log("  PASS: Suggest questions checks questions and links, replaces only the selected topics.");
}

// 4. Search from the existing Web search settings.
{
  assert.equal(createSearch({ webSearchEnabled: false, webSearchProvider: "tavily" }), undefined);
  assert.equal(createSearch({ webSearchEnabled: true, webSearchProvider: "none" }), undefined);
  const original = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => { seen.push({ url: String(url), body: JSON.parse(init.body) }); return new Response(JSON.stringify({ results: [{ title: "T", url: "https://x.example/", content: "snip" }] }), { status: 200, headers: { "content-type": "application/json" } }); };
  try {
    const search = createSearch({ webSearchEnabled: true, webSearchProvider: "tavily", tavilyApiKey: "", maxWebResults: 5 });
    assert.equal(typeof search, "function");
    const hits = await search("Atoms explained", signal());
    assert.deepEqual(hits, [{ title: "T", url: "https://x.example/", snippet: "snip" }]);
    assert.match(seen[0].url, /tavily/);
    assert.match(seen[0].body.query, /Atoms explained$/, "the topic name is the query (with the date prefix the search modules add)");
  } finally {
    globalThis.fetch = original;
  }
  assert.match(searchConsentMessage("Tavily"), /Only the topic names are sent, not the conversation/);
  console.log("  PASS: reading links use the Web search provider from Settings, with its own confirmation.");
}

// 5. Run controller: saved by session, one run at a time, dropped after delete, cancel writes nothing.
{
  const store = await createSessionStore(new IDBFactory(), () => 50);
  await store.appendTurn({ sessionId: "s1", userPrompt: "q", agentMessage: "a" });
  await store.saveRun("s1", { record: record() });
  const make = (rt) => new RunController({ store, createRuntime: async () => rt, prompts: PROMPTS });

  let end = await make(scripted({ annotations: [{ topic: "Atoms", details: ["Atoms make up matter."] }] })).startStudy("s1", "annotate", { topicIds: ["atoms"] });
  assert.equal(end.phase, "done");
  assert.match(end.message, /Added details to 1 topic/);
  assert.deepEqual((await store.loadOntology("s1")).record.topics.find((t) => t.id === "atoms").details, ["Atoms make up matter."]);

  end = await make(scripted({ questions: [{ topic: "Atoms", question: "What is an atom?" }] })).startStudy("s1", "questions", { topicIds: ["atoms"] });
  assert.match(end.message, /Wrote 1 study question/);
  assert.equal((await store.loadStudy("s1")).questions.length, 1);
  const u = await store.loadUsage("s1");
  assert.equal(u.annotate.calls, 1);
  assert.equal(u.questions.calls, 1);
  assert.match(usageLine(u), /Annotate: 1 call, 4 in \/ 2 out tokens\. Questions: 1 call/);

  const hang = scripted(() => "", { generate: (req) => new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")))) });
  const c = make(hang);
  const p = c.startStudy("s1", "annotate", { topicIds: [] });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await c.start("s1", { readChat: false })).phase, "annotate", "one run at a time");
  c.cancel();
  assert.equal((await p).phase, "cancelled");
  assert.deepEqual((await store.loadOntology("s1")).record.topics.find((t) => t.id === "atoms").details, ["Atoms make up matter."], "cancel writes nothing");

  let release;
  const slow = scripted(() => "", { generate: () => new Promise((res) => { release = () => res({ text: JSON.stringify({ questions: [{ topic: "Atoms", question: "Late?" }] }) }); }) });
  const c2 = make(slow);
  const p2 = c2.startStudy("s1", "questions", { topicIds: ["atoms"] });
  await new Promise((r) => setTimeout(r, 10));
  await store.deleteSession("s1");
  release();
  assert.match((await p2).message, /session was deleted/);
  assert.equal(await store.loadStudy("s1"), null, "study questions are deleted with the session and late results dropped");
  end = await make(scripted({})).startStudy("gone", "annotate", { topicIds: [] });
  assert.equal(end.message, "Session not found.");
  await assert.rejects(store.saveRun("x", { study: { version: 1, sessionId: "y", generatedAt: 1, questions: [], links: [] } }), /another session/);
  console.log("  PASS: study runs save under their session, share the one-run rule, cancel and drop correctly.");
}

// 6. The mirror carries the details.
{
  const r = record();
  r.topics[3].details = ["Atoms make up matter."];
  assert.ok(seedStatements(r, "t").some((s) => s.params.rows?.some?.((row) => Array.isArray(row.details))));
  const WASM = readFileSync("node_modules/@relate/relate-wasm/relate_bg.wasm");
  const mirror = new OntologyMirror(async (g) => {
    const relate = await import(`../node_modules/@relate/relate-wasm/relate.js?study=${g}`);
    relate.initSync({ module: WASM });
    return { createDb: () => new relate.RelateDb(), isWasmTrap: () => false };
  });
  await mirror.ensure(r, "t");
  const q = await mirror.query("MATCH (t:Term {id: 'atoms'}) RETURN t.details AS d");
  assert.deepEqual(q.rows[0].d, ["Atoms make up matter."]);
  mirror.dispose();
  console.log("  PASS: the RelateDB mirror carries Annotate details.");
}

// 7. Markup and bundling.
{
  const html = readFileSync("extension/options.html", "utf8");
  for (const id of ["annotateBtn", "questionsBtn", "readingLinks", "kgtab-questions", "kgpanel-questions"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(!/id="readingLinks"[^>]*checked/.test(html), "reading links are off by default");
  const js = readFileSync("extension/dist/options.js", "utf8");
  assert.ok(js.includes("You add short general-knowledge details") && js.includes("You write study questions"), "both prompts are bundled");
  const css = readFileSync("extension/styles.css", "utf8");
  assert.match(css, /\.kg-links a \{ color: var\(--text\)/, "links use the text colour for contrast");
  console.log("  PASS: Study controls, Questions tab and bundled prompts.");
}

console.log("\nALL ANNOTATE AND QUESTIONS TESTS PASSED!");
