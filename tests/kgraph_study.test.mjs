import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { runQuestionsStep, verifyQuestions, verifyLinks, validateStudySet } from "../extension/darshan_kgraph/core/questions.ts";
import { validateRecord, mergeRecords } from "../extension/darshan_kgraph/core/record.ts";
import { createSessionStore } from "../extension/darshan_kgraph/store/session-store.ts";
import { RunController } from "../extension/darshan_kgraph/options/run-controller.ts";
import { createSearch } from "../extension/darshan_kgraph/runtime-factory.ts";
import { seedStatements } from "../extension/darshan_kgraph/relate/schema.ts";
import { OntologyMirror } from "../extension/darshan_kgraph/relate/mirror.ts";
import { usageLine, renderUsage } from "../extension/darshan_kgraph/options/format.ts";
import { runGistStep, capWords, cleanGist, gistMarkdown, gistFileName, GIST_MAX_WORDS } from "../extension/darshan_kgraph/core/gist.ts";
import { renderPrompt } from "../extension/prompts/index.ts";
import { parseHTML } from "linkedom";
import { searchConsentMessage } from "../extension/darshan_kgraph/options/consent.ts";

globalThis.IDBKeyRange = IDBKeyRange;
console.log("Running Suggest questions and usage line tests...\n");

const PROMPTS = {
  ontology: readFileSync("extension/prompts/ontology.md", "utf8"),
  learningPath: readFileSync("extension/prompts/learning-path.md", "utf8"),
  questions: readFileSync("extension/prompts/questions.md", "utf8"),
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

// 1. Records from earlier builds: topic details still validate and merge (Annotate itself is removed).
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
  console.log("  PASS: topic details from earlier builds still validate and merge.");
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
  assert.match(rt.calls[0].prompt, /topics\[1\]\{label,status,definition,cDegree,cCloseness,cBetweenness,cProbeScore\}:\n  Atoms,missed_prior,Atoms def,0,0,0,0/, "model input is TOON with the status");
  assert.equal(r.study.links.length, 0, "reading links are off by default");
  assert.equal(rt.calls.length, 1);

  const noSearch = await runQuestionsStep({ record: record(), topicIds: ["atoms"], existing: null, runtime: scripted({ questions: [{ topic: "Atoms", question: "Why?" }], search: [{ topic: "Atoms" }] }), prompts: PROMPTS, signal: signal(), withLinks: true });
  assert.ok(noSearch.notes.some((n) => /web search is off/.test(n)));

  const searched = [];
  const withSearch = scripted({ questions: [{ topic: "Atoms", question: "Why?" }, { topic: "Glucose", question: "How?" }], search: [{ topic: "Atoms" }, { topic: "Glucose", query: "Glucose in cells" }, { topic: "Atoms", query: "again" }, { topic: "Unpicked" }] }, {
    search: async (q) => {
      searched.push(q);
      if (q.startsWith("Glucose")) throw new Error("quota");
      assert.equal(withSearch.calls.length, 1, "searches run only after the model call");
      return [{ title: "Atom", url: "https://example.org/atom" }, { title: "dup", url: "https://example.org/atom" }, { title: "http", url: "http://insecure.example/x" }, { title: "js", url: "javascript:alert(1)" }, { title: "B", url: "https://example.org/b" }, { title: "C", url: "https://example.org/c" }];
    },
  });
  const linked = await runQuestionsStep({ record: record(), topicIds: ["atoms", "glucose"], existing: null, runtime: withSearch, prompts: PROMPTS, signal: signal(), withLinks: true });
  assert.deepEqual([...searched].sort(), ["Atoms explained", "Glucose in cells"], "only the topics the model asked for, once each; a default query is the topic name");
  assert.deepEqual(linked.study.links.map((l) => l.url), ["https://example.org/atom", "https://example.org/b"], "https only, no duplicates, two per topic");
  assert.ok(linked.notes.some((n) => /No reading links for "Glucose": quota/.test(n)), "a failed search is a note, not a failure");
  assert.ok(!withSearch.calls[0].prompt.includes("recent") && !withSearch.calls[0].prompt.includes("example.org"), "no web page text reaches the model");

  const noAsk = [];
  await runQuestionsStep({ record: record(), topicIds: ["atoms"], existing: null, runtime: scripted({ questions: [{ topic: "Atoms", question: "Why?" }] }, { search: async (q) => (noAsk.push(q), []) }), prompts: PROMPTS, signal: signal(), withLinks: true });
  assert.deepEqual(noAsk, [], "the model asked for no search, so none runs");
  const failed = [];
  await assert.rejects(runQuestionsStep({ record: record(), topicIds: ["atoms"], existing: null, runtime: scripted({ questions: [], search: [{ topic: "Atoms" }] }, { search: async (q) => (failed.push(q), []) }), prompts: PROMPTS, signal: signal(), withLinks: true }), /no usable study questions/);
  assert.deepEqual(failed, [], "a run that fails at the model step costs no search");

  await assert.rejects(runQuestionsStep({ record: record(), topicIds: [], existing: null, runtime: scripted({}), prompts: PROMPTS, signal: signal() }), /Select at least one topic/);
  await assert.rejects(runQuestionsStep({ record: record(), topicIds: ["atoms"], existing: null, runtime: scripted({ questions: [] }), prompts: PROMPTS, signal: signal() }), /no usable study questions/);
  assert.equal(verifyQuestions({ questions: [{ topic: "Atoms", question: "x" }] }, record(), new Set(["glucose"])).length, 0);
  assert.deepEqual(verifyLinks("t", [{ title: "", url: "https://a.example/" }]), [{ topicId: "t", title: "https://a.example/", url: "https://a.example/" }]);
  assert.equal(validateStudySet({ ...existing, sessionId: "other" }, "s1"), null);
  assert.equal(validateStudySet({ ...existing, links: [{ topicId: "a", title: "t", url: "http://x" }] }, "s1").links.length, 0, "stored non-https links are dropped");
  console.log("  PASS: Suggest questions checks questions and links, replaces only the selected topics.");
}

// 3b. No topics given: the top share by cProbeScore, with the four properties in the prompt.
{
  const rec = {
    version: 1, sessionId: "s1", mainTopic: "hub", createdAt: 1, updatedAt: 2,
    topics: ["Hub", "Left", "Middle", "Bridge", "Leaf"].map((l) => topic(l)),
    relations: [["hub", "left"], ["hub", "middle"], ["hub", "bridge"], ["bridge", "leaf"]].map(([from, to]) => ({ id: `${from}|RELATED_TO|${to}`, from, to, type: "RELATED_TO", origin: "session", evidence: "e" })),
  };
  const rt = scripted({ questions: [{ topic: "Hub", question: "Why is the hub central?" }, { topic: "Leaf", question: "Not asked for." }] });
  const existing = { version: 1, sessionId: "s1", generatedAt: 1, questions: [{ topicId: "left", question: "Old question" }], links: [] };
  const r = await runQuestionsStep({ record: rec, existing, runtime: rt, prompts: PROMPTS, signal: signal() });
  assert.equal(r.topicIds.length, 4, "the top 80% of 5 topics, rounded up");
  const sent = rt.calls[0].prompt;
  assert.match(sent, /^Selected topics \(TOON\):\ntopics\[4\]\{label,status,definition,cDegree,cCloseness,cBetweenness,cProbeScore\}:/);
  assert.match(sent, /Hub,null,Hub def,3,/, "the hub row carries its properties");
  assert.match(PROMPTS.questions, /cProbeScore/, "the prompt tells the model how to use the properties");
  assert.deepEqual(r.study.questions.map((q) => q.topicId), ["hub"], "an automatic run replaces the whole set, and only chosen topics keep questions");
  await assert.rejects(runQuestionsStep({ record: { ...rec, topics: [], relations: [] }, existing: null, runtime: rt, prompts: PROMPTS, signal: signal() }), /no topics/);
  // Saved reading links stay unless the run found new ones for that topic.
  const oldLinks = { version: 1, sessionId: "s1", generatedAt: 1, questions: [], links: [{ topicId: "hub", title: "Old hub", url: "https://example.org/hub" }, { topicId: "leaf", title: "Old leaf", url: "https://example.org/leaf" }] };
  const linking = scripted({ questions: [{ topic: "Hub", question: "Why?" }], search: [{ topic: "Hub" }] }, { search: async () => [{ title: "New hub", url: "https://example.org/new" }] });
  const relinked = await runQuestionsStep({ record: rec, existing: oldLinks, runtime: linking, prompts: PROMPTS, signal: signal(), withLinks: true });
  assert.deepEqual(relinked.study.links.map((l) => l.title).sort(), ["New hub", "Old leaf"], "only the topic with new links loses its old ones");
  const noSearch = await runQuestionsStep({ record: rec, existing: oldLinks, runtime: scripted({ questions: [{ topic: "Hub", question: "Why?" }] }), prompts: PROMPTS, signal: signal(), withLinks: true });
  assert.equal(noSearch.study.links.length, 2, "a run without searches removes no links");
  // The Questions panel lists topics in the order they were chosen: highest cProbeScore first, then by label.
  const { topicsByProbeScore } = await import("../extension/darshan_kgraph/core/centrality.ts");
  const ordered = topicsByProbeScore(rec).map((t) => t.id);
  assert.equal(ordered[0], "hub", "the best connected topic comes first");
  assert.deepEqual(ordered.slice(0, 4).sort(), [...r.topicIds].sort(), "the chosen topics come before the one left out");
  assert.deepEqual(topicsByProbeScore({ topics: [topic("Beta"), topic("Alpha")], relations: [] }).map((t) => t.label), ["Alpha", "Beta"], "equal scores go by label");
  const graphSrc = readFileSync("extension/darshan_kgraph/options/graph-section.ts", "utf8");
  assert.match(graphSrc, /for \(const t of topicsByProbeScore\(record\)\)/, "the Questions panel uses that order");
  assert.ok(!/Pick topics in the Topics tab/.test(graphSrc), "no hint about picking topics, which is gone");
  console.log("  PASS: Suggest questions picks topics by cProbeScore and sends their properties.");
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

  let end;
  end = await make(scripted({ questions: [{ topic: "Atoms", question: "What is an atom?" }] })).startStudy("s1", "questions", { topicIds: ["atoms"] });
  assert.match(end.message, /Wrote 1 study question/);
  assert.equal((await store.loadStudy("s1")).questions.length, 1);
  const u = await store.loadUsage("s1");
  assert.equal(u.questions.calls, 1);
  assert.equal(usageLine(u), "Tokens · Questions 1 call ↑4 ↓2");

  const hang = scripted(() => "", { generate: (req) => new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")))) });
  const c = make(hang);
  const before = JSON.stringify(await store.loadStudy("s1"));
  const p = c.startStudy("s1", "questions", { topicIds: ["atoms"] });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await c.start("s1", { readChat: false })).phase, "questions", "one run at a time");
  c.cancel();
  assert.equal((await p).phase, "cancelled");
  assert.equal(JSON.stringify(await store.loadStudy("s1")), before, "cancel writes nothing");

  let release;
  const slow = scripted(() => "", { generate: () => new Promise((res) => { release = () => res({ text: JSON.stringify({ questions: [{ topic: "Atoms", question: "Late?" }] }) }); }) });
  const c2 = make(slow);
  const p2 = c2.startStudy("s1", "questions", { topicIds: ["atoms"] });
  await new Promise((r) => setTimeout(r, 10));
  await store.deleteSession("s1");
  release();
  assert.match((await p2).message, /session was deleted/);
  assert.equal(await store.loadStudy("s1"), null, "study questions are deleted with the session and late results dropped");
  end = await make(scripted({})).startStudy("gone", "questions", { topicIds: ["atoms"] });
  assert.equal(end.message, "Session not found.");
  await assert.rejects(store.saveRun("x", { study: { version: 1, sessionId: "y", generatedAt: 1, questions: [], links: [] } }), /another session/);
  console.log("  PASS: Suggest questions runs save under their session, share the one-run rule, cancel and drop correctly.");
}

// 6. Annotate details are no longer sent to the mirror; reading links are always on.
{
  const r = record();
  r.topics[3].details = ["Atoms make up matter."];
  assert.ok(!seedStatements(r, "t").some((s) => s.params.rows?.some?.((row) => "details" in row)), "details stay out of the mirror");
  const searched = [];
  const store = await createSessionStore(new IDBFactory(), () => 60);
  await store.appendTurn({ sessionId: "s1", userPrompt: "q", agentMessage: "a" });
  await store.saveRun("s1", { record: record() });
  const rt = scripted({ questions: [{ topic: "Atoms", question: "What is an atom?" }], search: [{ topic: "Atoms" }] }, { search: async (q) => (searched.push(q), [{ title: "A", url: "https://example.org/a" }]) });
  const c = new RunController({ store, createRuntime: async () => rt, prompts: PROMPTS });
  const end = await c.startStudy("s1", "questions", { topicIds: ["atoms"] });
  assert.equal(end.phase, "done");
  assert.deepEqual(searched, ["Atoms explained"], "reading links are fetched without a switch, for the topics the model asked for");
  assert.equal((await store.loadStudy("s1")).links.length, 1);
  const noSearch = await new RunController({ store, createRuntime: async () => scripted({ questions: [{ topic: "Atoms", question: "Why atoms?" }], search: [{ topic: "Atoms" }] }), prompts: PROMPTS }).startStudy("s1", "questions", { topicIds: ["atoms"] });
  assert.equal(noSearch.phase, "done", "questions are still written without a search provider");
  assert.ok(noSearch.notes.some((n) => /web search is off or not set up/.test(n)), "with a note on how to get links");
  void OntologyMirror;
  console.log("  PASS: no details in the mirror; reading links always on, with a note when search is not set up.");
}

// 6b. Compact usage line with coloured, named arrows.
{
  const usage = { ontology: { calls: 1, tokens: { input: 864, output: 2348, total: 3212 } }, path: { calls: 1, tokens: { input: 1272, output: 1326, total: 2598 } }, annotate: { calls: 1, tokens: { input: 544, output: 914, total: 1458 } }, questions: { calls: 2, tokens: null } };
  assert.equal(usageLine(usage), "Tokens · Ontology 1 call ↑864 ↓2348 · Learning path 1 call ↑1272 ↓1326 · Questions 2 calls, not reported", "no repeated 'tokens', annotate not shown");
  assert.equal(usageLine(null), "Tokens: no run recorded for this session yet.");
  const { document } = parseHTML("<!doctype html><p id='u'></p>");
  const el = document.getElementById("u");
  renderUsage(el, usage);
  assert.equal(el.textContent, usageLine(usage), "the DOM form reads the same");
  assert.equal(el.querySelectorAll(".kg-tok-in").length, 2);
  assert.equal(el.querySelectorAll(".kg-tok-out").length, 2);
  assert.equal(el.querySelector(".kg-tok-in").getAttribute("aria-label"), "input tokens");
  assert.equal(el.querySelector(".kg-tok-out").getAttribute("aria-label"), "output tokens");
  const css = readFileSync("extension/styles.css", "utf8");
  assert.match(css, /\.kg-tok-in \{ color: var\(--accent\); \}/);
  assert.match(css, /\.kg-tok-out \{ color: var\(--badge-ro-text\); \}/);
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  let themes = 0;
  for (const m of css.matchAll(/\[data-theme="(\w+)"\]\s*\{([^}]*)\}/g)) {
    const v = Object.fromEntries([...m[2].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((x) => [x[1], x[2]]));
    if (!v.bg) continue;
    themes += 1;
    assert.ok(ratio(v.accent, v.bg) >= 3, `${m[1]}: input arrow contrast`);
    assert.ok(ratio(v["badge-ro-text"], v.bg) >= 3, `${m[1]}: output arrow contrast`);
    assert.notEqual(v.accent.toLowerCase(), v["badge-ro-text"].toLowerCase(), `${m[1]}: the arrows differ`);
  }
  assert.ok(themes >= 6);
  console.log("  PASS: compact usage line; arrows coloured per theme, named, 3:1 contrast in every theme.");
}

// 7. Markup and bundling.
{
  const html = readFileSync("extension/options.html", "utf8");
  for (const id of ["questionsBtn", "kgtab-questions", "kgpanel-questions"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(!html.includes('id="annotateBtn"') && !html.includes('id="readingLinks"'), "Annotate and the Reading links switch are gone");
  const js = readFileSync("extension/dist/options.js", "utf8");
  assert.ok(js.includes("You write study questions") && !js.includes("You add short general-knowledge details"), "only the questions prompt is bundled");
  const css = readFileSync("extension/styles.css", "utf8");
  assert.match(css, /\.kg-links a \{ color: var\(--text\)/, "links use the text colour for contrast");
  console.log("  PASS: Study controls, Questions tab and bundled prompts.");
}

// 7. Session gist: one model call, about 100 words, saved with the session and dropped with it.
{
  const store = await createSessionStore(new IDBFactory(), () => 70);
  await store.appendTurn({ sessionId: "g1", rootAddress: "https://site.test", userPrompt: "How does photosynthesis work?", agentMessage: "Plants turn light, water and carbon dioxide into glucose." });
  const read = await store.readSession("g1");
  const long = `"${"word ".repeat(300)}"`;
  const rt = scripted(() => `\`\`\`\n# ${long}\n\`\`\``);
  const prompt = renderPrompt("gist", { persona: "student" });
  assert.match(prompt, /about 100 words/);
  const { gist } = await runGistStep({ sources: read.sources, turnCount: read.summary.turnCount, runtime: rt, prompt, signal: signal() });
  assert.equal(rt.calls.length, 1, "one model call");
  assert.match(rt.calls[0].prompt, /photosynthesis/);
  assert.ok(gist.text.split(/\s+/).length <= GIST_MAX_WORDS + 1 && gist.text.endsWith("…"), "a long answer is cut to the word limit");
  assert.ok(!/```|^#|^"/.test(gist.text), "no fence, heading mark or quotes");
  assert.deepEqual([gist.sessionId, gist.rootAddress, gist.turnCount], ["g1", "https://site.test", 1]);
  assert.equal(capWords("a  b\nc", 5), "a b c");
  assert.equal(cleanGist("“Short gist.”"), "Short gist.");
  await assert.rejects(runGistStep({ sources: { sessionId: "e", messages: [] }, turnCount: 0, runtime: scripted("x"), prompt, signal: signal() }), /no text to summarize/);
  await assert.rejects(runGistStep({ sources: read.sources, turnCount: 1, runtime: scripted("   "), prompt, signal: signal() }), /returned no gist/);

  assert.equal(await store.loadGist("g1"), null, "no gist until one is saved");
  assert.equal(await store.saveGist(gist), true);
  assert.deepEqual(await store.loadGist("g1"), gist, "the saved gist comes back as it was");
  assert.equal(await store.saveGist({ ...gist, sessionId: "nobody" }), false, "no session, nothing written");
  await assert.rejects(store.saveGist({ ...gist, text: "" }), /not valid/);
  assert.equal(await store.saveGist({ ...gist, rootAddress: "https://other.test" }), false, "another root address is another session");
  const md = gistMarkdown(gist, "How does\nphotosynthesis work?");
  assert.match(md, /^# Gist: How does photosynthesis work\?\n\nPage: https:\/\/site\.test\nWritten: 1970-01-01\n\n/);
  assert.equal(gistFileName("a/b c:1"), "darshan_gist_abc1.md");
  await store.deleteSession("g1");
  assert.equal(await store.loadGist("g1"), null, "the gist is deleted with the session");
  console.log("  PASS: gist is one model call, capped, saved with its session and dropped with it.");
}

// 8. Sessions tab: three gist buttons; only [Gist] works until a gist exists.
{
  const html = readFileSync("extension/options.html", "utf8");
  for (const id of ["gistWriteBtn", "gistDownloadBtn", "gistCopyBtn"]) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /id="gistDownloadBtn"[^>]*\bdisabled\b/);
  assert.match(html, /id="gistCopyBtn"[^>]*\bdisabled\b/);
  const src = readFileSync("extension/darshan_kgraph/options/sessions-section.ts", "utf8");
  assert.match(src, /gistWriteBtn\.disabled = [^;]*storedGist !== null/, "[Gist] is off once a gist exists");
  assert.match(src, /gistDownloadBtn\.disabled = storedGist === null/, "download needs a gist");
  assert.match(src, /gistCopyBtn\.disabled = storedGist === null/, "copy needs a gist");
  console.log("  PASS: gist buttons start with only [Gist] usable.");
}

console.log("\nALL SUGGEST QUESTIONS TESTS PASSED!");
