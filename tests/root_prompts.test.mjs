import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

import { rootAddressOf, isRootAddress, sameSession, sessionKey } from "../extension/darshan_kgraph/core/root.ts";
import { validateRecord, mergeRecords } from "../extension/darshan_kgraph/core/record.ts";
import { buildProfile, validateProfile } from "../extension/darshan_kgraph/core/profile.ts";
import { createSessionStore } from "../extension/darshan_kgraph/store/session-store.ts";
import { createTurnRecorder } from "../extension/darshan_kgraph/store/turn-recorder.ts";
import { RunController } from "../extension/darshan_kgraph/options/run-controller.ts";
import { createBus } from "../extension/darshan_kgraph/options/bus.ts";
import { groupSessions, pickerChoices, sessionRow } from "../extension/darshan_kgraph/options/format.ts";
import { withVisit, withoutTab, currentPageRoot, recordVisit, registerExtensionTab, readPageRoot } from "../extension/darshan_kgraph/page-root.ts";
import { rankCandidates } from "../extension/darshan_kgraph/core/past-search.ts";
import * as A from "../extension/darshan_kgraph/archive/store.ts";
import { PROMPT_TEMPLATES, PERSONAS, DEFAULT_PERSONA, renderPrompt, kgraphPrompts, personaLines, toolDateLine, asPersona } from "../extension/prompts/index.ts";
import { systemInstruction, withToolDate } from "../extension/schema.ts";
import { sendPrompt } from "../extension/providers.ts";
import { pingPrompt } from "../extension/connection-tester.ts";
import { buildPrompt } from "../extension/decision/common.ts";
import { ontologyContextBlock } from "../extension/darshan_kgraph/tools/index.ts";

globalThis.IDBKeyRange = IDBKeyRange;
console.log("Running root address and prompt tests...\n");

const relate = await import("../node_modules/@relate/relate-wasm/relate.js");
relate.initSync({ module: readFileSync("node_modules/@relate/relate-wasm/relate_bg.wasm") });
const mem = () => new relate.RelateDb();
const W = "https://en.wikipedia.org";
const topic = (label, extra = {}) => ({ id: label.toLowerCase().replace(/\s+/g, "-"), label, definition: `${label} def`, origin: "session", ...extra });
const rec = (sessionId, rootAddress, labels = ["Photosynthesis", "Chlorophyll"]) => ({ version: 1, sessionId, ...(rootAddress ? { rootAddress } : {}), topics: labels.map((l) => topic(l)), relations: [], createdAt: 1, updatedAt: 2 });
const prof = (sessionId, rootAddress, words = ["photosynthesis"]) => ({ version: 1, sessionId, ...(rootAddress ? { rootAddress } : {}), title: `T ${sessionId}`, writtenAt: 1, topWords: words });

// 1. Root address and the pair.
{
  assert.equal(rootAddressOf("https://en.wikipedia.org/wiki/Leaf?x=1#top"), W);
  assert.equal(rootAddressOf("http://localhost:8000/a"), "http://localhost:8000");
  for (const u of ["chrome://newtab/", "about:blank", "file:///x", "", undefined, "not a url", "chrome-extension://abc/options.html"]) assert.equal(rootAddressOf(u), "", String(u));
  assert.ok(isRootAddress("") && isRootAddress(W) && !isRootAddress(`${W}/wiki`));
  assert.ok(sameSession({ sessionId: "a" }, { sessionId: "a", rootAddress: "" }), "absent and empty are the same");
  assert.ok(!sameSession({ sessionId: "a", rootAddress: W }, { sessionId: "a" }));
  assert.notEqual(sessionKey({ sessionId: "a", rootAddress: W }), sessionKey({ sessionId: "a" }));
  console.log("  PASS: root address is scheme, host and port; a session is root address and session id together.");
}

// 2. Record and profile carry the same root address.
{
  const r = validateRecord(rec("s", W));
  assert.equal(r.record.rootAddress, W);
  assert.equal(validateRecord(rec("s", "")).record.rootAddress, undefined, "empty stays absent, so old records are unchanged");
  assert.match(validateRecord({ ...rec("s"), rootAddress: `${W}/wiki/Leaf` }).reason, /invalid root address/);
  assert.equal(mergeRecords(rec("s", W), rec("s", "https://other.org")).rootAddress, W, "the base session's root address stays");
  const p = buildProfile({ sessionId: "s", title: "t", record: r.record, messages: [], now: 1 });
  assert.equal(p.rootAddress, W, "the profile takes the record's root address");
  assert.ok(validateProfile(p, "s"));
  assert.equal(validateProfile({ ...p, rootAddress: "https://x.org/path" }, "s"), null);
  console.log("  PASS: record and profile keep the root address, validated, equal, and empty for old data.");
}

// 3. Recorder, store and run controller.
{
  const store = await createSessionStore(new IDBFactory(), () => 7);
  let n = 0;
  const rec1 = createTurnRecorder({ getStore: async () => store, isEnabled: () => true, makeId: () => `s${++n}` });
  await rec1.record("What is photosynthesis in a leaf and why is chlorophyll green? ".repeat(4), "Plants use light.", `${W}/wiki/Leaf`);
  await rec1.record("And glucose?", "Sugar.", `${W}/wiki/Glucose`);
  assert.equal(rec1.currentSessionId(), "s1", "same site, same session");
  await rec1.record("Other site", "ok", "https://example.org/x");
  assert.equal(rec1.currentSessionId(), "s2", "a new root address starts a new session");
  await rec1.record("New tab", "ok", "chrome://newtab/");
  assert.equal(rec1.currentRootAddress(), "", "no http(s) address: empty root address");
  const list = await store.listSessions();
  const s1 = list.find((s) => s.sessionId === "s1");
  assert.equal(s1.rootAddress, W);
  assert.equal(s1.turnCount, 2);
  assert.ok(!JSON.stringify(list).includes("/wiki/"), "the full address is never saved");
  await assert.rejects(store.appendTurn({ sessionId: "s1", rootAddress: "https://example.org", userPrompt: "x" }), /another page/);
  const read = await store.readSession("s1");
  assert.equal(read.sources.rootAddress, W);

  await assert.rejects(store.saveRun("s1", { record: rec("s1", "https://example.org") }), /root address differs/, "a result of another site is refused");
  await assert.rejects(store.saveRun("s1", { profile: prof("s1", "") }), /root address differs/);
  assert.equal(await store.saveRun("s1", { record: rec("s1", W), profile: prof("s1", W) }), true);
  assert.equal((await store.loadOntology("s1")).record.rootAddress, W);

  const ONT = JSON.stringify({ mainTopic: "Photosynthesis", topics: [{ label: "Photosynthesis", definition: "d", origin: "session" }, { label: "Chlorophyll", definition: "d", origin: "session" }], relations: [] });
  let promptsAsked = 0;
  const rt = { now: () => 9, makeId: () => "i", async generate(req) { return { text: req.system.includes("concept map") ? ONT : JSON.stringify({ statuses: [{ topic: "Chlorophyll", status: "covered" }], steps: [] }) }; } };
  const store2 = await createSessionStore(new IDBFactory(), () => 7);
  await store2.appendTurn({ sessionId: "a", rootAddress: W, userPrompt: "Explain photosynthesis and chlorophyll in a leaf please. ".repeat(15), agentMessage: "Photosynthesis uses chlorophyll." });
  const c = new RunController({ store: store2, createRuntime: async () => rt, prompts: () => (promptsAsked++, kgraphPrompts("student")) });
  const end = await c.start("a", { readChat: false });
  assert.equal(end.phase, "done");
  assert.equal(promptsAsked, 1, "prompts are rendered when the run starts");
  assert.equal((await store2.loadOntology("a")).record.rootAddress, W, "the built record carries the session's root address");
  assert.equal((await store2.loadProfile("a")).rootAddress, W, "and so does the profile");
  console.log("  PASS: turns save only the root address; a new site starts a new session; saves of another site are refused.");
}

// 4. Archive: the pair identifies a session; import keeps matches.
{
  const db = mem();
  A.writeSession(db, { profile: prof("same", W), record: rec("same", W), archivedAt: 5 });
  A.writeSession(db, { profile: prof("same", "https://example.org"), record: rec("same", "https://example.org", ["Tax"]), archivedAt: 6 });
  assert.equal(A.countSessions(db), 2, "same session id on two sites are two sessions");
  assert.equal(A.loadRecord(db, "same", W).record.topics[0].label, "Photosynthesis");
  assert.equal(A.loadRecord(db, "same", "https://example.org").record.topics[0].label, "Tax");
  assert.equal(A.loadRecord(db, "same", ""), null);
  assert.throws(() => A.writeSession(db, { profile: prof("x", ""), record: rec("x", W), archivedAt: 1 }), /root address differs/, "profile and record of different sites are rejected");
  A.removeSession(db, "same", "https://example.org");
  assert.equal(A.countSessions(db), 1);
  // Nodes written before the root address existed have no rootAddress property and count as "".
  A.run(db, "CREATE (s:Session $p)", { p: { sessionId: "old", title: "Old", writtenAt: 1, archivedAt: 1, topWords: ["w"], record: JSON.stringify(rec("old", "")) } });
  assert.equal(A.listSessions(db).find((s) => s.sessionId === "old").rootAddress, "");
  assert.ok(A.loadRecord(db, "old", "").ok);

  const source = mem();
  A.writeSession(source, { profile: prof("same", W), record: rec("same", W, ["Photosynthesis", "Chlorophyll", "Glucose"]), archivedAt: 1 });
  A.writeSession(source, { profile: prof("same", "https://example.org"), record: rec("same", "https://example.org"), archivedAt: 1 });
  A.writeSession(source, { profile: prof("new", ""), record: rec("new", ""), archivedAt: 1 });
  const file = A.exportScript(source, new Date(0)).text;
  assert.ok(file.includes(`rootAddress: '${W}'`), "the export carries the root address");
  const before = JSON.stringify(A.loadRecord(db, "same", W));
  const archivedAtBefore = A.listSessions(db).find((s) => s.sessionId === "same" && s.rootAddress === W).archivedAt;
  const report = A.importScript(db, file, 999, mem());
  const out = Object.fromEntries(report.sessions.map((s) => [`${s.rootAddress}|${s.sessionId}`, [s.outcome, s.reason]]));
  assert.deepEqual(out[`${W}|same`], ["kept", "the archive already holds this session"]);
  assert.deepEqual(out["https://example.org|same"], ["added", undefined], "same id on another site is a new session");
  assert.deepEqual(out["|new"], ["added", undefined]);
  assert.equal(JSON.stringify(A.loadRecord(db, "same", W)), before, "the kept copy is untouched (record)");
  assert.equal(A.listSessions(db).find((s) => s.sessionId === "same" && s.rootAddress === W).archivedAt, archivedAtBefore, "and its archived time");
  assert.ok(!report.sessions.some((s) => s.outcome === "merged" || s.outcome === "unchanged"));
  assert.throws(() => A.importScript(mem(), file.replace(`sessionId: 'new', rootAddress: ''`, `sessionId: 'new', rootAddress: 'https://x.org'`), 1, mem()), /different root addresses|no listed session/, "a profile and record of different sites in a file are refused");
  console.log("  PASS: archive keys, loads, prunes and imports by the pair; a match is kept as it is.");
}

const sessionsSrc = () => readFileSync("extension/darshan_kgraph/options/sessions-section.ts", "utf8");

// 5. Past-session search and the Sessions tab.
{
  const c = (sessionId, rootAddress) => ({ profile: prof(sessionId, rootAddress, ["a", "b"]), source: "live", loadRecord: async () => null });
  const ranked = rankCandidates(["a", "b"], [c("x", W), c("x", "https://example.org")], 0.5, { sessionId: "x", rootAddress: W });
  assert.deepEqual(ranked.map((m) => m.candidate.profile.rootAddress), ["https://example.org"], "only the very same pair is excluded");

  const sessions = [{ sessionId: "1", rootAddress: W }, { sessionId: "2" }, { sessionId: "3", rootAddress: "https://example.org" }, { sessionId: "4", rootAddress: W }];
  const g = groupSessions(sessions, W);
  assert.deepEqual(g.here.map((s) => s.sessionId), ["1", "4"], "this site's sessions first, order kept");
  assert.deepEqual(g.others.map((s) => s.sessionId), ["2", "3"], "then all the others, including no root address");
  assert.deepEqual(groupSessions(sessions, ""), { here: null, others: sessions }, "no current site: one list");
  // The Graph tab's picker: sessions with a graph, not the active one, with labels that name one session each.
  const mk = (sessionId, title, updatedAt) => ({ sessionId, title, createdAt: 0, updatedAt, turnCount: 1 });
  const all = [mk("a", "Atoms", 3), mk("b", "Atoms", 2), mk("c", "Cells", 1), mk("d", "No graph", 0), mk("e", "Atoms", 3)];
  const choices = pickerChoices(all, new Set(["a", "b", "c", "e"]), "c", "en-US");
  assert.deepEqual(choices.map((x) => x.id), ["a", "b", "e"], "only sessions with a graph, without the active one, order kept");
  assert.equal(new Set(choices.map((x) => x.label)).size, 3, "every label is unique");
  assert.ok(choices.every((x) => x.label.startsWith("Atoms")));
  assert.deepEqual(pickerChoices(all, new Set(["c"]), "c"), [], "nothing else to switch to");
  const bus = createBus();
  assert.equal(await bus.select("a"), false, "no Sessions tab yet: refused");
  bus.setSelector(async (id) => id === "a");
  assert.deepEqual([await bus.select("a"), await bus.select("z")], [true, false], "the Sessions tab decides");
  const optionsHtml = readFileSync("extension/options.html", "utf8");
  assert.match(optionsHtml, /<input type="text" id="graphPicker"[^>]*list="graphPickerList"/);
  assert.match(optionsHtml, /<datalist id="graphPickerList">/);
  assert.match(sessionsSrc(), /optionsBus\.setSelector\(async \(id\) => \{\n    if \(busy\(\)/, "a run, gist or delete refuses the switch");
  assert.match(sessionRow({ sessionId: "1", title: "t", rootAddress: W, createdAt: 0, updatedAt: 0, turnCount: 1 }, false).meta, new RegExp(`^${W}, 1 turn`));

  let h = withVisit([], { tabId: 1, root: W, at: 1 });
  h = withVisit(h, { tabId: 9, root: "", at: 2 }); // the options page
  h = withVisit(h, { tabId: 1, root: W, at: 3 });
  h = withVisit(h, { tabId: 9, root: "", at: 4 });
  assert.equal(currentPageRoot(h, [9]), W, "the options page never counts");
  assert.equal(currentPageRoot(withVisit(h, { tabId: 2, root: "", at: 5 }), [9]), "", "a chrome:// page has no root address");
  assert.equal(withoutTab(h, 1).length, 1);
  const area = (() => { const m = {}; return { m, async get(k) { const ks = Array.isArray(k) ? k : [k]; return Object.fromEntries(ks.filter((x) => x in m).map((x) => [x, m[x]])); }, async set(o) { Object.assign(m, o); } }; })();
  await recordVisit(area, 5, `${W}/wiki/Leaf`, 1);
  await recordVisit(area, 6, "chrome-extension://id/options.html", 2);
  await registerExtensionTab(area, 6);
  assert.equal(await readPageRoot(area), W);
  const html = readFileSync("extension/options.html", "utf8");
  assert.ok(html.includes('<div id="sessionList" class="session-groups">'));
  console.log("  PASS: past search and Sessions tab grouping use the pair; the options page is skipped.");
}

// 6. Prompts: one directory, persona first, month date, filled at use.
{
  const top = readdirSync("extension/prompts").filter((f) => f.endsWith(".md")).sort();
  assert.deepEqual(top, ["chat-system.md", "connection-ping.md", "gist.md", "learning-path.md", "ontology.md", "questions.md", "suggest-query.md"]);
  for (const f of top) {
    const t = readFileSync(`extension/prompts/${f}`, "utf8");
    assert.ok(t.startsWith("{persona}"), `${f} begins with the persona placeholder`);
    assert.ok(t.includes("Let's deliberate as of {current_month}, {current_year}."), `${f} carries the month date`);
  }
  assert.deepEqual(readdirSync("extension/prompts/personas").sort(), ["general.md", "student.md", "technologist.md"]);
  for (const f of readdirSync("extension/prompts/fragments")) assert.ok(!readFileSync(`extension/prompts/fragments/${f}`, "utf8").includes("{persona}"), `fragments/${f} has no persona`);
  assert.equal(DEFAULT_PERSONA, "technologist");
  assert.deepEqual(PERSONAS.map((p) => p.id), ["technologist", "general", "student"]);
  assert.equal(asPersona("pirate"), "technologist");
  assert.equal(new Set(PERSONAS.map((p) => personaLines(p.id))).size, 3, "each persona has its own lines");
  const date = new Date("2026-12-08T10:00:00Z");
  for (const p of PERSONAS) {
    for (const name of Object.keys(PROMPT_TEMPLATES)) {
      const out = renderPrompt(name, { persona: p.id, date, values: { tools: "[]" } });
      assert.ok(out.startsWith(personaLines(p.id)), `${name} starts with the ${p.id} lines`);
      assert.ok(out.includes("Let's deliberate as of December, 2026."));
      assert.ok(!/\{(persona|current_month|current_year|tools)\}/.test(out), `${name}: no placeholder is sent`);
    }
  }
  const sys = systemInstruction(["EXTRA"], "student", date);
  assert.ok(sys.startsWith(personaLines("student")) && sys.endsWith("EXTRA"));
  assert.ok(!/Today's date|Monday|Tuesday|December 8/.test(sys), "no exact date in the chat system prompt");
  assert.match(pingPrompt("general"), /^You are speaking with a general reader[\s\S]*Respond with only the word OK/);
  assert.ok(!buildPrompt({ state: "s", question: { type: "yes_no", question: "q?" } }).includes("You are speaking with"), "decision prompts have no persona");
  const kp = kgraphPrompts("student", date);
  assert.ok(kp.ontology.startsWith(personaLines("student")) && kp.ontology.includes("{{MAX_TOPICS}}"), "the core still fills its own limits");
  const block = ontologyContextBlock(rec("s", W));
  assert.match(block[0], /^Session Ontology Context/);
  assert.match(block[1], /^ontologySummary:/);
  assert.match(block[2], /Missed prior topics/);
  assert.ok(!block.join("\n").includes("{persona}") && !block.join("\n").includes("{summary}"));
  console.log("  PASS: every prompt starts with the persona and carries the month date; placeholders are filled at use.");
}

// 7. The request: system prompt with the persona, each tool's text with the date.
{
  assert.equal(toolDateLine(new Date("2026-12-08")), "(As of December, 2026.)");
  assert.equal(withToolDate([{ name: "t", description: "Look up." }], new Date("2026-12-08"))[0].description, "Look up. (As of December, 2026.)");
  const original = globalThis.fetch;
  let body = null;
  globalThis.fetch = async (_url, init) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "hi" }] } }] }), { status: 200 }); };
  try {
    await sendPrompt({ settings: { provider: "gemini", geminiApiKey: "k", geminiModel: "m", persona: "student" }, message: "q", history: [], tools: [{ name: "lookup", source: "builtin", description: "Look up a word.", inputSchema: { type: "object", properties: {} } }], executeTool: async () => null, log: () => {} });
  } finally {
    globalThis.fetch = original;
  }
  const { month, year } = { month: new Date().toLocaleString("en-US", { month: "long" }), year: new Date().getFullYear() };
  assert.ok(body.systemInstruction.parts[0].text.startsWith(personaLines("student")), "the chat uses the chosen persona");
  assert.ok(body.systemInstruction.parts[0].text.includes(`as of ${month}, ${year}.`));
  assert.equal(body.tools[0].functionDeclarations[0].description, `Look up a word. (As of ${month}, ${year}.)`, "the tool text carries the month date");
  const html = readFileSync("extension/options.html", "utf8");
  for (const p of PERSONAS) assert.ok(html.includes(`name="persona" value="${p.id}"`), `persona ${p.id} on the settings page`);
  console.log("  PASS: chat requests carry the persona and the month date in the system prompt and on each tool.");
}

console.log("\nALL ROOT ADDRESS AND PROMPT TESTS PASSED!");
