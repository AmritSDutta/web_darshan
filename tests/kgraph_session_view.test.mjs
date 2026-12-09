import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { parseHTML } from "linkedom";

import { pickSessions, sessionLinks, toLayoutModel, sessionDetails, nodeRadius, MAX_VIEW_SESSIONS } from "../extension/darshan_kgraph/session-view/model.ts";
import { loadViewData, loadSessionRecord } from "../extension/darshan_kgraph/session-view/data.ts";
import { createSessionRenderer, sessionAriaLabel } from "../extension/darshan_kgraph/session-view/renderer.ts";
import { ringsLayout } from "../extension/darshan_kgraph/view/layouts/rings.ts";
import { forceLayout } from "../extension/darshan_kgraph/view/layouts/force.ts";
import { keyIntent } from "../extension/darshan_kgraph/view/nav.ts";
import { createSessionStore } from "../extension/darshan_kgraph/store/session-store.ts";
import { sessionKey } from "../extension/darshan_kgraph/core/root.ts";
import { clusterSessions, clusterAgainst, clusterLetter, clusterWords, CLUSTER_LINK_FLOOR } from "../extension/darshan_kgraph/core/cluster.ts";
import { reclusterSessions, clusteringBusy } from "../extension/darshan_kgraph/clusters.ts";
import { RunController } from "../extension/darshan_kgraph/options/run-controller.ts";

globalThis.IDBKeyRange = IDBKeyRange;
console.log("Running Session view tests...\n");

const node = (id, extra = {}) => {
  const n = { sessionId: id, rootAddress: "", title: `Session ${id}`, source: "live", writtenAt: 1, topicCount: 5, topWords: ["a", "b", "c"], active: false, ...extra };
  return { ...n, key: sessionKey(n) };
};
const K = (id, root = "") => sessionKey({ sessionId: id, rootAddress: root });
const topic = (label, extra = {}) => ({ id: label.toLowerCase(), label, definition: `${label} def`, origin: "session", ...extra });
const record = (sid, n = 3, extra = {}) => ({ version: 1, sessionId: sid, topics: Array.from({ length: n }, (_, i) => topic(`Concept${i}`)), relations: [], createdAt: 1, updatedAt: 2, ...extra });

// 1. Picking, cap and order.
{
  const live = [node("l1", { writtenAt: 5 }), node("l2", { writtenAt: 9 }), node("act", { writtenAt: 1 })];
  const archived = [node("a1", { source: "archived", writtenAt: 3 }), node("a2", { source: "archived", writtenAt: 7 })];
  const { nodes, leftOut } = pickSessions(live, archived, "act");
  assert.deepEqual(nodes.map((n) => n.sessionId), ["act", "l2", "l1", "a2", "a1"], "active first, then live, then newest archived");
  assert.equal(nodes[0].active, true);
  assert.equal(nodes.filter((n) => n.active).length, 1);
  assert.equal(leftOut, 0);
  const many = pickSessions(Array.from({ length: 150 }, (_, i) => node(`l${i}`, { writtenAt: i })), Array.from({ length: 80 }, (_, i) => node(`a${i}`, { source: "archived", writtenAt: i })), null);
  assert.equal(many.nodes.length, MAX_VIEW_SESSIONS);
  assert.equal(many.leftOut, 30);
  assert.ok(many.nodes.slice(0, 150).every((n) => n.source === "live"), "live sessions come before archived ones");
  assert.equal(many.nodes.at(-1).sessionId, "a30", "the newest archived ones are kept");
  console.log("  PASS: at most 200 sessions: active first, then live, then the newest archived; left-out count.");
}

// 2. Links, details and size.
{
  const nodes = [node("x", { topWords: ["a", "b", "c", "d"] }), node("y", { topWords: ["a", "b", "c", "e"] }), node("z", { topWords: ["q"] })];
  let links = sessionLinks(nodes, 0.5);
  assert.deepEqual(links.map((l) => [l.from, l.to, l.score, l.shared]), [[K("x"), K("y"), 0.6, ["a", "b", "c"]]]);
  assert.equal(sessionLinks(nodes, 0.7).length, 0, "the slider threshold filters links");
  assert.equal(sessionLinks(nodes, 0).length, 1, "a score of 0 never links");
  links = sessionLinks(nodes, 0.5);
  const d = sessionDetails(K("x"), nodes, links);
  assert.deepEqual(d.linked, [{ key: K("y"), title: "Session y", score: 0.6, shared: ["a", "b", "c"] }]);
  assert.equal(d.sourceText, "Live session");
  assert.ok(!JSON.stringify(d).includes("embedding"), "no embedding fields in the details");
  assert.equal(sessionDetails("nope", nodes, links), null);
  assert.ok(nodeRadius(0) < nodeRadius(10) && nodeRadius(10) < nodeRadius(30));
  assert.equal(nodeRadius(300), nodeRadius(30), "size is capped");
  const m = toLayoutModel([{ ...nodes[0], active: true }, nodes[1]], links);
  assert.equal(m.mainTopic, K("x"), "the layouts centre the active session");
  console.log("  PASS: Jaccard links with scores and shared words, details, size by topic count.");
}

// 3. Data: live (computed profile when missing), archived always, archive failure keeps live.
{
  const store = await createSessionStore(new IDBFactory(), () => 10);
  for (const id of ["withProfile", "ontologyOnly", "plain"]) await store.appendTurn({ sessionId: id, userPrompt: `about ${id}`, agentMessage: "ok" });
  await store.saveRun("withProfile", { record: record("withProfile", 4), profile: { version: 1, sessionId: "withProfile", title: "P", writtenAt: 99, topWords: ["w"] } });
  await store.saveRun("ontologyOnly", { record: record("ontologyOnly", 2) });
  const archive = { list: async () => [{ sessionId: "gone", title: "Gone", writtenAt: 1, archivedAt: 50, topWords: ["w"], topicCount: 7 }], loadRecord: async (id) => (id === "gone" ? { ok: true, record: record("gone", 7) } : null) };
  const data = await loadViewData(store, archive, "ontologyOnly");
  assert.deepEqual(data.live.map((n) => n.sessionId).sort(), ["ontologyOnly", "withProfile"]);
  assert.equal(data.withoutOntology, 1);
  const oo = data.live.find((n) => n.sessionId === "ontologyOnly");
  assert.ok(oo.topWords.includes("concept0") && oo.active, "a profile is computed from the ontology; the active session is marked");
  assert.equal(data.live.find((n) => n.sessionId === "withProfile").topicCount, 4);
  assert.deepEqual(data.archived.map((n) => [n.sessionId, n.source, n.topicCount, n.writtenAt]), [["gone", "archived", 7, 50]]);
  const broken = await loadViewData(store, { list: async () => { throw new Error("The archive is open in another tab."); } }, null);
  assert.equal(broken.live.length, 2, "live sessions are still shown");
  assert.match(broken.archiveProblem, /Archived sessions are not shown: The archive is open in another tab/);

  assert.equal((await loadSessionRecord({ sessionId: "withProfile", source: "live" }, store, archive)).record.topics.length, 4);
  assert.equal((await loadSessionRecord({ sessionId: "gone", source: "archived" }, store, archive)).record.sessionId, "gone");
  assert.match((await loadSessionRecord({ sessionId: "plain", source: "live" }, store, archive)).reason, /no ontology yet/);
  assert.match((await loadSessionRecord({ sessionId: "x", source: "archived" }, store, { loadRecord: async () => ({ ok: false, reason: "bad" }) })).reason, /not valid: bad/, "archived records are validated before drawing");
  assert.match((await loadSessionRecord({ sessionId: "x", source: "archived" }, store, { loadRecord: async () => { throw new Error("timeout"); } })).reason, /could not be loaded: timeout/);
  console.log("  PASS: live and archived sessions gathered; archive failure keeps live sessions with the reason; records validated.");
}

// 4. Renderer: solid versus dashed, active ring, scores, plain text, keyboard and double click.
{
  const { document } = parseHTML("<!doctype html><div id='h'></div>");
  const host = document.getElementById("h");
  const nodes = [node("a", { active: true, title: "<img src=x onerror=alert(1)>A", topWords: ["p", "q", "r"] }), node("b", { source: "archived", topWords: ["p", "q", "s"] }), node("c", { topWords: ["z"] })];
  const links = sessionLinks(nodes, 0.4);
  const model = toLayoutModel(nodes, links);
  const events = [];
  const r = createSessionRenderer(host, { onSelect: (id) => events.push(["select", id]), onOpen: (id) => events.push(["open", id]), onAnchor: (id) => events.push(["anchor", id]), onCursor: (id) => events.push(["cursor", id]) });
  r.render({ nodes, links, model, positions: ringsLayout(model), selectedId: null, anchorId: null, cursorId: null, zoom: 1, restoreFocus: false });
  const svg = host.querySelector("svg");
  assert.equal(svg.querySelectorAll("img, script").length, 0, "titles are plain text");
  assert.ok(svg.querySelector(".sv-archived") && svg.querySelector(".sv-live"), "live and archived differ by class (solid versus dashed)");
  assert.equal(svg.querySelectorAll(".sv-active-ring").length, 1, "the active session is marked");
  assert.deepEqual([...svg.querySelectorAll(".sv-score")].map((t) => t.textContent), ["0.50"], "links are labelled with their score");
  assert.equal([...svg.querySelectorAll(".sv-node")].filter((n) => n.getAttribute("tabindex") === "0").length, 1, "one tab stop");
  assert.match(svg.querySelector(`[data-id="${K("b")}"]`).getAttribute("aria-label"), /archived session, 5 topics, 1 link/);
  assert.match(sessionAriaLabel(nodes[0], 1), /active$/);
  const fire = (target, type, init = {}) => { const e = new document.defaultView.Event(type, { bubbles: true, cancelable: true }); Object.assign(e, init); target.dispatchEvent(e); };
  const a = svg.querySelector(`[data-id="${K("a")}"]`);
  fire(a, "click");
  fire(a, "dblclick");
  fire(a, "keydown", { key: "Enter" });
  fire(a, "keydown", { key: " " });
  assert.deepEqual(events, [["cursor", K("a")], ["select", K("a")], ["open", K("a")], ["anchor", K("a")], ["select", K("a")]]);
  assert.deepEqual(keyIntent("ArrowRight", { model, cursorId: K("a"), anchorId: K("a") }), { type: "cursor", id: K("b") }, "arrow keys move between linked sessions after Enter");
  r.destroy();
  console.log("  PASS: renderer: solid/dashed, active ring, scores, plain text, one tab stop, keyboard and double click.");
}

// 4b. Session clusters: Louvain over top words; seeded keeps numbers, fresh ignores them; stored and drawn.
{
  const plants = ["plant", "leaf", "light", "sugar", "cell"];
  const tax = ["tax", "income", "rate", "bracket", "return"];
  const s = (key, topWords, cCluster) => ({ key, topWords, ...(cCluster ? { cCluster } : {}) });
  const items = [s("p1", plants), s("p2", [...plants.slice(0, 4), "water"]), s("p3", [...plants.slice(1), "root"]), s("t1", tax), s("t2", [...tax.slice(0, 4), "refund"]), s("t3", [...tax.slice(1), "form"]), s("lone", ["guitar", "chord"])];
  const fresh = clusterSessions(items, { seeded: false });
  assert.deepEqual(Object.fromEntries(fresh), { p1: 1, p2: 1, p3: 1, t1: 2, t2: 2, t3: 2, lone: 3 }, "two groups and a session alone, numbered largest first");
  assert.deepEqual(clusterSessions([...items].reverse(), { seeded: false }), fresh, "the input order does not matter");
  const stored = items.map((it, i) => ({ ...it, cCluster: 40 - i }));
  assert.deepEqual(clusterSessions(stored, { seeded: false }), fresh, "a fresh run ignores stored numbers");
  const seeded = items.map((it) => ({ ...it, cCluster: it.key[0] === "p" ? 7 : it.key[0] === "t" ? 3 : 9 }));
  const next = clusterSessions([...seeded, s("p4", [...plants.slice(0, 3), "stem", "soil"])], { seeded: true });
  assert.deepEqual(Object.fromEntries(next), { p1: 7, p2: 7, p3: 7, p4: 7, t1: 3, t2: 3, t3: 3, lone: 9 }, "seeded: numbers carry over and a new session joins its group");
  const split = clusterSessions([s("a", plants, 5), s("b", tax, 5)], { seeded: true });
  assert.notEqual(split.get("a"), split.get("b"), "seeded sessions that no longer link can split");
  assert.equal(new Set(split.values()).has(5), true, "one of them keeps the stored number");
  assert.ok(CLUSTER_LINK_FLOOR > 0 && CLUSTER_LINK_FLOOR < 0.5);
  assert.deepEqual([1, 2, 26, 27, 52].map(clusterLetter), ["A", "B", "Z", "AA", "AZ"]);
  assert.deepEqual(clusterWords([{ topWords: plants }, { topWords: [...plants.slice(0, 4), "water"] }, { topWords: ["leaf", "x"] }]), ["leaf", "plant", "light"]);
  assert.deepEqual(clusterSessions([], { seeded: false }), new Map());

  // Stored on live profiles and archived sessions; a fresh run needs the archive, a seeded one goes on without it.
  const store = await createSessionStore(new IDBFactory(), () => 10);
  const prof = (id, topWords) => ({ version: 1, sessionId: id, title: id, writtenAt: 5, topWords });
  for (const [id, w] of [["p1", plants], ["p2", [...plants.slice(0, 4), "water"]], ["t1", tax]]) {
    await store.appendTurn({ sessionId: id, userPrompt: `about ${id}`, agentMessage: "ok" });
    await store.saveRun(id, { record: record(id, 2), profile: prof(id, w) });
  }
  const written = [];
  const archive = {
    list: async () => [{ sessionId: "t2", rootAddress: "", title: "T2", writtenAt: 1, archivedAt: 3, topWords: [...tax.slice(0, 4), "refund"], topicCount: 2, cCluster: 9 }],
    loadRecord: async () => null,
    setClusters: async (rows) => (written.push(...rows), rows.length),
  };
  const r = await reclusterSessions(store, archive, { fresh: true });
  assert.deepEqual([r.sessions, r.groups, r.archiveProblem], [4, 2, ""]);
  const c = Object.fromEntries((await store.listProfiles()).map((p) => [p.sessionId, p.cCluster]));
  assert.equal(c.p1, c.p2, "live sessions in one group share a number");
  assert.notEqual(c.p1, c.t1);
  assert.deepEqual(written, [{ sessionId: "t2", rootAddress: "", cCluster: c.t1 }], "the archived session joins the live tax session, and only changed numbers are written");
  assert.equal(await store.saveClusters(new Map([["p1", c.p1], ["nobody", 4]])), 0, "unchanged numbers and unknown sessions are not written");
  // Live sessions first; the archive step is separate, has a time limit, and a failure there leaves live numbers written.
  const locked = { ...archive, list: async () => { throw new Error("The archive is open in another tab."); } };
  const partial = await reclusterSessions(store, locked, { fresh: false });
  assert.deepEqual([partial.sessions, partial.archiveProblem], [3, "Archived sessions kept their old clusters: The archive is open in another tab."]);
  let lateWrites = 0;
  const slow = { list: () => new Promise((done) => setTimeout(() => done([]), 200)), setClusters: async () => ((lateWrites += 1), 0) };
  const timed = await reclusterSessions(store, slow, { fresh: true, archiveTimeoutMs: 20 });
  assert.match(timed.archiveProblem, /did not answer within 0 seconds/);
  await new Promise((done) => setTimeout(done, 250));
  assert.equal(lateWrites, 0, "nothing is written to the archive after the time limit");
  const cancelled = new AbortController();
  cancelled.abort();
  assert.match((await reclusterSessions(store, archive, { fresh: false, signal: cancelled.signal })).archiveProblem, /cancelled/, "Cancel skips the archive step");
  // Runs never overlap: the second waits for the first.
  const order = [];
  const gate = { listProfiles: async () => (order.push("list"), []), saveClusters: async () => (order.push("save"), 0) };
  const one = reclusterSessions(gate, { list: async () => (order.push("archive"), []), setClusters: async () => 0 }, { fresh: true });
  const two = reclusterSessions(gate, { list: async () => (order.push("archive"), []), setClusters: async () => 0 }, { fresh: true });
  assert.equal(clusteringBusy(), true);
  await Promise.all([one, two]);
  assert.deepEqual(order, ["list", "save", "archive", "list", "save", "archive"]);
  assert.equal(clusteringBusy(), false);
  // Archived sessions join the live cluster they link to most; the others cluster among themselves on free numbers.
  const liveMap = new Map([["p", { topWords: plants, cCluster: 2 }], ["t", { topWords: tax, cCluster: 5 }]]);
  const guitar = ["guitar", "chord", "string"];
  const against = clusterAgainst([s("ap", [...plants.slice(0, 4), "x"], 2), s("g1", guitar, 5), s("g2", [...guitar.slice(0, 2), "fret"], 5), s("solo", ["zzz"])], liveMap, { seeded: true });
  assert.equal(against.get("ap"), 2);
  assert.equal(against.get("g1"), against.get("g2"), "archived sessions linked to no live one group together");
  assert.ok(![2, 5].includes(against.get("g1")), "and never take a live cluster's number, even when they had it");
  assert.ok(![2, 5, against.get("g1")].includes(against.get("solo")));
  const fresh2 = clusterAgainst([s("g1", guitar, 1), s("g2", [...guitar.slice(0, 2), "fret"], 1)], liveMap, { seeded: false });
  assert.deepEqual([...new Set(fresh2.values())], [6], "fresh: numbers follow the highest live number");
  await reclusterSessions(store, archive, { fresh: true });
  const data = await loadViewData(store, archive, null);
  assert.equal(data.live.find((n) => n.sessionId === "p1").cCluster, c.p1, "the Session view reads the stored number");

  // Update runs the seeded clustering after it writes the profile; a failure there never fails the run.
  let calls = 0;
  const ONT = { mainTopic: "Photosynthesis", topics: [{ label: "Photosynthesis", definition: "d", origin: "session" }, { label: "Chlorophyll", definition: "d", origin: "session" }], relations: [] };
  const rt = { now: () => 99, makeId: () => "id", async generate(req) { return { text: JSON.stringify(/learning path/i.test(req.system) ? { statuses: [{ topic: "Chlorophyll", status: "covered" }], steps: [] } : ONT) }; } };
  await store.appendTurn({ sessionId: "u", userPrompt: "Please explain photosynthesis and chlorophyll in a leaf, and how glucose is made from light. ".repeat(9), agentMessage: "Photosynthesis happens in chlorophyll." });
  const controller = new RunController({ store, createRuntime: async () => rt, prompts: { ontology: "ontology", learningPath: "learning path" }, recluster: async () => { calls += 1; throw new Error("archive down"); } });
  const end = await controller.start("u", { readChat: false });
  assert.equal(calls, 1, "clusters are updated once after the profile is written");
  assert.equal(end.phase, "done", "a clustering failure does not fail the run");

  // Drawn: a group gets a tone class and a letter; a session alone gets neither.
  const { document } = parseHTML("<!doctype html><div id='h'></div>");
  const host = document.getElementById("h");
  const nodes = [node("a", { cCluster: 1 }), node("b", { cCluster: 1 }), node("c", { cCluster: 2 })];
  const links = sessionLinks(nodes, 0.4);
  const model = toLayoutModel(nodes, links);
  createSessionRenderer(host, { onSelect() {}, onOpen() {}, onAnchor() {}, onCursor() {} }).render({ nodes, links, model, positions: ringsLayout(model), selectedId: null, anchorId: null, cursorId: null, zoom: 1, restoreFocus: false });
  assert.equal(host.querySelectorAll(".sv-cluster-0").length, 2);
  assert.deepEqual([...host.querySelectorAll(".sv-cluster-tag")].map((t) => t.textContent), ["A", "A"]);
  assert.match(host.querySelector(`[data-id="${K("a")}"]`).getAttribute("aria-label"), /cluster A/, "the cluster is named for screen readers");
  assert.doesNotMatch(host.querySelector(`[data-id="${K("c")}"]`).getAttribute("aria-label"), /cluster/);
  assert.equal(sessionDetails(K("a"), nodes, links).cCluster, 1);
  const host2 = document.getElementById("h");
  createSessionRenderer(host2, { onSelect() {}, onOpen() {}, onAnchor() {}, onCursor() {} }).render({ nodes, links, model, positions: ringsLayout(model), selectedId: null, anchorId: null, cursorId: null, zoom: 1, restoreFocus: false, clusterSizes: new Map([[1, 2], [2, 3]]) });
  assert.equal(host2.querySelectorAll(".sv-cluster-tag").length, 3, "sizes count every loaded session, so a group partly left out of the drawing still shows");
  console.log("  PASS: session clusters: Louvain groups, seeded and fresh numbering, stored, used by Update, drawn with letters.");
}

// 5. 200 nodes draw in under 2 seconds with either layout.
{
  const { document } = parseHTML("<!doctype html><div id='h'></div>");
  const host = document.getElementById("h");
  const vocab = Array.from({ length: 60 }, (_, i) => `w${i}`);
  const nodes = Array.from({ length: 200 }, (_, i) => node(`s${i}`, { topicCount: i % 31, topWords: Array.from({ length: 25 }, (_, k) => vocab[(i * 7 + k * 3) % 60]) }));
  for (const layout of [ringsLayout, forceLayout]) {
    const t0 = performance.now();
    const links = sessionLinks(nodes, 0.5);
    const model = toLayoutModel(nodes, links);
    const r = createSessionRenderer(host, { onSelect() {}, onOpen() {}, onAnchor() {}, onCursor() {} });
    r.render({ nodes, links, model, positions: layout(model), selectedId: null, anchorId: null, cursorId: null, zoom: 1, restoreFocus: false });
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `200 sessions drawn in ${ms.toFixed(0)} ms`);
  }
  console.log("  PASS: 200 sessions with links draw in under 2 seconds with Rings and Force.");
}

// 6. Page: entry, layout, slider, read-only screen.
{
  const html = readFileSync("extension/options.html", "utf8");
  const tabs = [...html.matchAll(/data-page-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabs, ["Settings", "Sessions", "Graph", "Session view", "Archive", "Memory", "Help"]);
  const section = html.slice(html.indexOf('id="page-session-view"'), html.indexOf('id="page-archive"'));
  for (const id of ["svHost", "svDetails", "svThreshold", "svReclusterBtn", "svClusters", "svZoomIn", "svExpandBtn", "svOne", "svBack", "svOneHost", "sv1tab-details", "sv1tab-topics", "sv1tab-glossary"]) assert.ok(section.includes(`id="${id}"`), id);
  assert.match(section, /id="svThreshold"[^>]*min="0" max="1" step="0.05"/);
  for (const word of ["Analyze", "Update", "Annotate", "Suggest questions", "Generate learning path", "Delete"]) assert.ok(!section.includes(`>${word}`), `no ${word} action in the Session view`);
  assert.ok(section.includes("&larr; All sessions"));
  const css = readFileSync("extension/styles.css", "utf8");
  assert.match(css, /\.sv-root \.sv-main \{ grid-template-columns: minmax\(0, 3fr\) minmax\(260px, 1fr\); \}/, "about three quarters graph, one quarter panel");
  assert.match(css, /\.sv-archived \.sv-shape \{ stroke-dasharray/);
  const src = readFileSync("extension/darshan_kgraph/options/session-view-section.ts", "utf8");
  for (const call of ["saveRun", "deleteSession", "markDeleted", ".write(", ".prune(", "importScript", "deleteStore", "clearAll", "chrome.storage.local.set"]) assert.ok(!src.includes(call), `the Session view never calls ${call}`);
  assert.equal(src.match(/reclusterSessions\(/g).length, 1, "its one write is Re-evaluate clusters, run fresh");
  assert.match(src, /reclusterSessions\(await getStore\(\), archive, \{ fresh: true \}\)/);
  assert.ok(!/cosine|embed(ding)?s?\s*[:=(]|\/embeddings/i.test(src + readFileSync("extension/darshan_kgraph/session-view/model.ts", "utf8")), "no embeddings or cosine");
  console.log("  PASS: Session view tab, 3:1 layout, slider, read-only screen with Details/Topics/Glossary, and Re-evaluate clusters as the only action.");
}

console.log("\nALL SESSION VIEW TESTS PASSED!");
