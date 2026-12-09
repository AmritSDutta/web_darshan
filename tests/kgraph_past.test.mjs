import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { words, topWords, buildProfile, jaccard, sharedWords, queryWords, validateProfile, PROFILE_WORDS, PROFILE_CHAT_CHARS } from "../extension/darshan_kgraph/core/profile.ts";
import { rankCandidates, clusterCandidates, searchPastSessions, pastSearchToon, OFF_NOTE, PAST_MAX_CHARS } from "../extension/darshan_kgraph/core/past-search.ts";
import { createSessionStore } from "../extension/darshan_kgraph/store/session-store.ts";
import { RunController } from "../extension/darshan_kgraph/options/run-controller.ts";
import { liveCandidates, createKgraphSidebar } from "../extension/darshan_kgraph/tools/session-context.ts";
import { executePastSearch, getKgraphTools, PAST_TOOL, isKgraphTool } from "../extension/darshan_kgraph/tools/index.ts";
import { buildAgentTools, routeTool } from "../extension/tools.ts";
import { loadPastSettings, savePastSettings, clampThreshold, PAST_ENABLED_KEY, PAST_THRESHOLD_KEY } from "../extension/darshan_kgraph/past-settings.ts";

globalThis.IDBKeyRange = IDBKeyRange;
console.log("Running session profile and past-session search tests...\n");

const PROMPTS = {
  ontology: readFileSync("extension/prompts/ontology.md", "utf8"),
  learningPath: readFileSync("extension/prompts/learning-path.md", "utf8"),
};
const topic = (label, origin = "session", extra = {}) => ({ id: label.toLowerCase().replace(/ /g, "-"), label, definition: `${label} definition`, origin, ...extra });
const rec = (sessionId, labels, extra = {}) => ({ version: 1, sessionId, topics: labels.map((l) => topic(l)), relations: [], createdAt: 1, updatedAt: 2, ...extra });
const profile = (sessionId, topWordsList, writtenAt = 1) => ({ version: 1, sessionId, title: `T ${sessionId}`, writtenAt, topWords: topWordsList });

// 1. Words and profiles.
{
  assert.deepEqual(words("The Café's PHOTOSYNTHESIS, in 2026: 42 is a number!"), ["cafe", "photosynthesis", "number"]);
  const r = rec("a", ["Photosynthesis", "Chlorophyll"]);
  const top = topWords(r, [{ sender: "user", text: "glucose glucose glucose glucose glucose sugar" }]);
  assert.equal(top[0], "glucose", "5 chat mentions beat a label (3) plus its definition (1)");
  assert.equal(top[1], "photosynthesis", "ties go to the word seen first");
  assert.ok(top.indexOf("photosynthesis") < top.indexOf("definition"), "labels count three times, definitions once");
  assert.ok(top.length <= PROFILE_WORDS);
  const long = "oldword ".repeat(3000) + "fill ".repeat(PROFILE_CHAT_CHARS / 5) + "newword";
  const t2 = topWords(null, [{ sender: "user", text: long }]);
  assert.ok(t2.includes("newword") && !t2.includes("oldword"), "only the newest 40,000 characters of chat count");
  const p = buildProfile({ sessionId: "a", title: "Plants", record: r, messages: [], now: 7 });
  assert.deepEqual(Object.keys(p).sort(), ["sessionId", "title", "topWords", "version", "writtenAt"], "no vector or embedding field");
  assert.ok(validateProfile(p, "a"));
  assert.equal(validateProfile({ ...p, embedding: [0.1] }, "a"), null, "a profile with an embedding field is refused");
  assert.equal(validateProfile({ ...p, embeddingModel: "x" }, "a"), null);
  assert.equal(validateProfile(p, "b"), null, "wrong session id");
  assert.equal(validateProfile({ ...p, topWords: Array(26).fill("w") }), null);
  console.log("  PASS: profiles: folded words, weights, newest chat only, no embedding fields.");
}

// 2. Jaccard, threshold, at most five, query first.
{
  assert.equal(jaccard(["a", "b", "c"], ["b", "c", "d"]), 0.5);
  assert.equal(jaccard([], []), 0);
  assert.deepEqual(sharedWords(["a", "b", "c"], ["c", "b"]), ["b", "c"]);
  assert.deepEqual(queryWords(["x", "y"], "Stomata and x"), ["stomata", "x", "y"]);
  assert.equal(queryWords(Array.from({ length: 25 }, (_, i) => `w${i}`), "first").length, 25);
  const mine = ["a", "b", "c", "d"];
  const cands = [
    { profile: profile("self", mine), source: "live", loadRecord: async () => null },
    { profile: profile("half", ["a", "b", "c", "x", "y"].slice(0, 4).concat()), source: "live", loadRecord: async () => null },
    { profile: profile("low", ["a", "z", "q", "r"]), source: "live", loadRecord: async () => null },
    ...Array.from({ length: 7 }, (_, i) => ({ profile: profile(`same${i}`, mine, i), source: "live", loadRecord: async () => null })),
  ];
  const ranked = rankCandidates(mine, cands, 0.5, "self");
  assert.equal(ranked.length, 5, "at most five matches");
  assert.ok(ranked.every((m) => m.candidate.profile.sessionId !== "self"), "the current session is not its own match");
  assert.ok(!ranked.some((m) => m.candidate.profile.sessionId === "low"), "below the threshold");
  assert.equal(ranked[0].candidate.profile.sessionId, "same6", "ties go to the newest");
  console.log("  PASS: Jaccard on word sets, threshold, five matches, newest first on ties.");
}

// 2b. Same session cluster: the stored number decides, the threshold does not; without one, as before.
{
  const p = (id, w, cCluster, writtenAt = 1) => ({ profile: { ...profile(id, w, writtenAt), ...(cCluster ? { cCluster } : {}) }, source: "live", loadRecord: async () => null });
  assert.ok(validateProfile({ ...profile("a", ["w"]), cCluster: 3 }, "a"), "a profile may carry its cluster number");
  for (const bad of [0, -1, 1.5, "2", null]) assert.equal(validateProfile({ ...profile("a", ["w"]), cCluster: bad }, "a"), null, `cCluster ${String(bad)} is refused`);
  const mine = ["a", "b", "c", "d"];
  const pool = [p("self", mine, 2), p("chain", ["c", "x", "y", "z"], 2), p("twin", mine, 1), p("near", ["a", "b", "c", "q"], 2, 5), p("far", ["k"], 2, 9)];
  const ranked = clusterCandidates(mine, pool, 2, { sessionId: "self", rootAddress: "" });
  assert.deepEqual(ranked.map((m) => m.candidate.profile.sessionId), ["near", "chain", "far"], "same cluster only, best score first, below the threshold too");
  assert.deepEqual(clusterCandidates(mine, pool, undefined, null), []);
  const base = { current: { sessionId: "self", rootAddress: "" }, currentWords: mine, live: pool, archived: [], includeArchived: true, threshold: 0.5 };
  const byCluster = await searchPastSessions({ ...base, currentCluster: 2 });
  assert.equal(byCluster.cluster, 2);
  assert.ok(!byCluster.matches.some((m) => m.sessionId === "twin"), "a better match in another cluster is left out");
  assert.match(pastSearchToon(byCluster, 0.5), /^matchedBy: same session cluster\n/);
  const alone = await searchPastSessions({ ...base, currentCluster: 7 });
  assert.equal(alone.cluster, undefined, "alone in its cluster: compared with every session, as before");
  assert.deepEqual(alone.matches.map((m) => m.sessionId), ["twin", "near"]);
  assert.match(pastSearchToon(alone, 0.5), /^threshold: 0.5\n/);
  console.log("  PASS: past search reads the stored cluster; the threshold applies only without one.");
}

// 3. Live always; archived only when on, with the note when off; TOON under 12 KB.
{
  const r = rec("old", ["Photosynthesis", "Chlorophyll", "Glucose"], { mainTopic: "photosynthesis", path: { steps: [{ from: "chlorophyll", to: "glucose" }], generatedAt: 1, readsChat: false } });
  const live = [{ profile: profile("old", ["photosynthesis", "chlorophyll", "glucose"]), source: "live", loadRecord: async () => r }];
  const archived = [{ profile: profile("gone", ["photosynthesis", "chlorophyll", "glucose"]), source: "archived", loadRecord: async () => r }];
  const base = { currentId: "now", currentWords: ["photosynthesis", "chlorophyll", "glucose"], live, archived, threshold: 0.5 };
  const off = await searchPastSessions({ ...base, includeArchived: false });
  assert.deepEqual(off.matches.map((m) => m.source), ["live"]);
  assert.equal(off.note, OFF_NOTE);
  const on = await searchPastSessions({ ...base, includeArchived: true });
  assert.deepEqual(on.matches.map((m) => m.source).sort(), ["archived", "live"]);
  assert.equal(on.note, undefined);
  const text = pastSearchToon(off, 0.5);
  assert.match(text, /^threshold: 0.5\ncomparedWords\[3\]: photosynthesis,chlorophyll,glucose\nnote: user prefers not to use old conversations\nmatches\[1\]:/);
  assert.match(text, /source: live/);
  assert.match(text, /score: 1/);
  assert.match(text, /learningPath: Chlorophyll -> Glucose/);
  assert.match(text, /topics\[3\]\{label,status,definition\}:/);
  assert.match(pastSearchToon({ matches: [], words: ["a"] }, 0.5), /result: no past session is similar enough/);

  const bigRecord = rec("big", Array.from({ length: 30 }, (_, i) => `Topic ${i} ${"x".repeat(60)}`));
  bigRecord.topics.forEach((t) => (t.definition = "d".repeat(380)));
  const many = { matches: Array.from({ length: 5 }, (_, i) => ({ sessionId: `m${i}`, title: "t", source: "live", score: 0.9, sharedWords: ["a"], writtenAt: 0, record: bigRecord })), words: ["a"] };
  const capped = pastSearchToon(many, 0.5);
  assert.ok(capped.length <= PAST_MAX_CHARS + 40, `capped at about 12 KB (${capped.length})`);
  assert.ok(!/topics\[(1[6-9]|[2-9]\d)\]/.test(capped), "at most 15 topics per match");
  console.log("  PASS: live always searched, archived only when on (note when off), TOON result capped near 12 KB.");
}

// 4. Store and run controller: profile at the end of each build, and on a path failure; deleted with the session.
{
  const store = await createSessionStore(new IDBFactory(), () => 77);
  const text = "Please explain photosynthesis and chlorophyll in a leaf, and how glucose is made from light. ".repeat(9);
  await store.appendTurn({ sessionId: "a", userPrompt: text, agentMessage: "Photosynthesis happens in chlorophyll." });
  const ONT = JSON.stringify({ mainTopic: "Photosynthesis", topics: [{ label: "Photosynthesis", definition: "d", origin: "session" }, { label: "Chlorophyll", definition: "d", origin: "session" }, { label: "Glucose", definition: "d", origin: "session" }], relations: [] });
  const rt = (pathFails) => ({ now: () => 99, makeId: () => "i", async generate(req) {
    if (req.system.includes("concept map")) return { text: ONT };
    if (pathFails) throw new Error("path down");
    return { text: JSON.stringify({ statuses: [{ topic: "Chlorophyll", status: "covered" }], steps: [] }) };
  } });
  let c = new RunController({ store, createRuntime: async () => rt(true), prompts: PROMPTS });
  let end = await c.start("a", { readChat: false });
  assert.equal(end.failedStep, "path");
  let p = await store.loadProfile("a");
  assert.ok(p, "a profile is written when the path step fails after the ontology was rebuilt");
  assert.equal(p.writtenAt, 99);
  assert.ok(p.topWords.includes("photosynthesis") && p.topWords.includes("leaf"), "labels and the conversation count");
  c = new RunController({ store, createRuntime: async () => rt(false), prompts: PROMPTS });
  end = await c.start("a", { readChat: false });
  assert.equal(end.phase, "done");
  assert.ok(await store.loadProfile("a"));
  assert.equal((await store.listProfiles()).length, 1);
  await assert.rejects(store.saveRun("a", { profile: { ...p, vector: [1] } }), /not valid/);
  await store.deleteSession("a");
  assert.equal(await store.loadProfile("a"), null, "deleting a session removes its profile");
  console.log("  PASS: profiles are saved after each build and on a path failure, and deleted with the session.");
}

// 5. The side panel tool on the real store.
{
  const store = await createSessionStore(new IDBFactory(), () => 5);
  for (const id of ["now", "old", "other", "imported"]) await store.appendTurn({ sessionId: id, userPrompt: `about ${id}`, agentMessage: "ok" });
  await store.saveRun("now", { record: rec("now", ["Photosynthesis", "Chlorophyll"]), profile: profile("now", ["photosynthesis", "chlorophyll", "glucose"]) });
  await store.saveRun("old", { record: rec("old", ["Photosynthesis", "Glucose"]), profile: profile("old", ["photosynthesis", "chlorophyll", "glucose", "light"]) });
  await store.saveRun("other", { profile: profile("other", ["tax", "law", "court"]) });
  await store.saveRun("imported", { record: rec("imported", ["Photosynthesis", "Chlorophyll", "Glucose"]) });
  const live = await liveCandidates(store);
  assert.deepEqual(live.map((c) => c.profile.sessionId).sort(), ["imported", "now", "old", "other"], "a session with an ontology but no profile gets one computed");

  let current = "now";
  const settings = { enabled: false, threshold: 0.5 };
  const panel = createKgraphSidebar({ getStore: async () => store, currentSessionId: () => current, loader: async () => { throw new Error("no engine needed"); }, pastSettings: async () => settings });
  assert.equal(await panel.hasPast(), true);
  const out = await panel.run(PAST_TOOL, {});
  assert.match(out, /note: user prefers not to use old conversations/);
  assert.match(out, /title: about old/);
  assert.ok(!/title: about now/.test(out) && !/title: about other/.test(out), "not itself, not below the threshold");
  const q = await panel.run(PAST_TOOL, { query: "tax law court" });
  assert.match(q, /comparedWords\[6\]: tax,law,court,photosynthesis,chlorophyll,glucose/, "query words come first");
  assert.match(q, /title: about other/, "the query finds the session about its words");
  current = "fresh";
  await store.appendTurn({ sessionId: "fresh", userPrompt: "hi", agentMessage: "hi" });
  assert.match(await panel.run(PAST_TOOL, {}), /this session has no profile yet/);
  assert.doesNotThrow(() => panel.dispose());
  console.log("  PASS: the side panel tool reads the store, skips itself and puts query words first.");
}

// 6. Offering and routing, settings.
{
  assert.ok(!getKgraphTools({ hasOntology: false, hasPast: false }).length);
  assert.deepEqual(getKgraphTools({ hasOntology: false, hasPast: true }).map((t) => t.name), [PAST_TOOL]);
  assert.ok(buildAgentTools({ hasPast: true }).some((t) => t.name === PAST_TOOL && t.annotations.readOnlyHint === true));
  assert.ok(!buildAgentTools({}).some((t) => t.name === PAST_TOOL));
  assert.equal(routeTool(PAST_TOOL, null), "kgraph");
  assert.ok(isKgraphTool(PAST_TOOL));
  assert.match(getKgraphTools({ hasPast: true, hasOntology: false })[0].description, /no embeddings/);

  const area = (() => { const m = {}; return { m, async get(keys) { return Object.fromEntries(keys.filter((k) => k in m).map((k) => [k, m[k]])); }, async set(o) { Object.assign(m, o); } }; })();
  assert.deepEqual(await loadPastSettings(area), { enabled: false, threshold: 0.5 }, "off by default, threshold 0.5");
  await savePastSettings({ enabled: true, threshold: 1.7 }, area);
  assert.deepEqual(area.m, { [PAST_ENABLED_KEY]: true, [PAST_THRESHOLD_KEY]: 1 });
  assert.ok(Object.keys(area.m).every((k) => k.startsWith("darshan_kgraph_past_")));
  assert.equal(clampThreshold("abc"), 0.5);
  assert.equal(clampThreshold(-1), 0);
  const html = readFileSync("extension/options.html", "utf8");
  assert.ok(html.includes('id="pastSearchEnabled"') && html.includes('id="pastSearchThreshold"'));
  const fieldset = html.slice(html.indexOf("Session search options"), html.indexOf("</fieldset>", html.indexOf("Session search options")));
  assert.ok(!/<select|id="[^"]*(embed|method)/i.test(fieldset), "no embeddings switch or method selector");
  assert.equal((fieldset.match(/<input/g) || []).length, 2, "only the on/off switch and the threshold");
  console.log("  PASS: offered only when other sessions exist, routed as kgraph, settings under darshan_kgraph_past_.");
}

// 7. No embeddings anywhere in the extension code.
{
  const src = ["core/profile.ts", "core/past-search.ts", "tools/index.ts", "tools/session-context.ts", "past-settings.ts"].map((f) => readFileSync(`extension/darshan_kgraph/${f}`, "utf8")).join("\n");
  assert.ok(!/cosine|embed(ding)?s?\s*[:=(]|\/embeddings/i.test(src), "no cosine, no embedding request");
  console.log("  PASS: no cosine similarity and no embedding request.");
}

console.log("\nALL PAST-SESSION SEARCH TESTS PASSED!");
