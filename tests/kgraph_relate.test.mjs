import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

import { encodeToon, toonTable, needsQuotes } from "../extension/darshan_kgraph/core/toon.ts";
import { describeOntology } from "../extension/darshan_kgraph/core/path.ts";
import { findWriteClause, stripLiteralsAndComments, statsShowWrite } from "../extension/darshan_kgraph/relate/readonly.ts";
import { seedStatements, REL_NAME } from "../extension/darshan_kgraph/relate/schema.ts";
import { OntologyMirror, MirrorError } from "../extension/darshan_kgraph/relate/mirror.ts";
import { executeKgraphTool, getKgraphTools, isKgraphTool, rowsToToon, ontologyContextBlock, QUERY_TOOL, SUMMARY_TOOL, NO_ONTOLOGY } from "../extension/darshan_kgraph/tools/index.ts";
import { buildAgentTools, routeTool, executeRouted } from "../extension/tools.ts";
import { isStale, sha256Hex, builtHashes } from "../extension/build-check.ts";

console.log("Running RelateDB mirror, query tools and TOON tests...\n");

const WASM = readFileSync("node_modules/@relate/relate-wasm/relate_bg.wasm");
/** Node loader: a fresh module instance per generation, as in the browser loader. */
const nodeLoader = async (generation) => {
  const relate = await import(`../node_modules/@relate/relate-wasm/relate.js?g=${generation}`);
  const trap = await import("../node_modules/@relate/relate-wasm/trap.js");
  relate.initSync({ module: WASM });
  return { createDb: () => new relate.RelateDb(), isWasmTrap: (e) => trap.isWasmTrap(e) };
};

const topic = (label, origin = "session", extra = {}) => ({ id: label.toLowerCase().replace(/ /g, "-"), label, definition: `${label} def`, origin, ...extra });
const rel = (from, type, to, origin = "session") => ({ id: `${from}|${type}|${to}`, from, to, type, origin, evidence: `${from} ${type} ${to}.` });
const record = () => ({
  version: 1, sessionId: "s1", mainTopic: "photosynthesis", createdAt: 1, updatedAt: 2,
  topics: [
    topic("Photosynthesis", "session", { status: "covered" }),
    topic("Chlorophyll", "session", { status: "covered" }),
    topic("Glucose", "session", { status: "cover_next" }),
    topic("Atoms", "general", { status: "missed_prior", onPath: true }),
    { ...topic("Light, \"energy\""), id: "light-energy", origin: "general" },
  ],
  relations: [rel("chlorophyll", "PART_OF", "photosynthesis"), rel("photosynthesis", "CAUSES", "glucose"), rel("photosynthesis", "REQUIRES", "light-energy", "general"), rel("atoms", "RELATED_TO", "chlorophyll", "general")],
  path: { steps: [{ from: "atoms", to: "chlorophyll" }, { from: "chlorophyll", to: "glucose" }], generatedAt: 5, readsChat: false },
});

// 1. TOON.
{
  assert.equal(encodeToon({ a: 1, b: "x", c: null, d: true }), "a: 1\nb: x\nc: null\nd: true");
  assert.equal(encodeToon({ tags: ["a", "b c", "1", ""] }), 'tags[4]: a,b c,"1",""');
  assert.equal(encodeToon({ rows: [{ x: 1, y: "a,b" }, { x: 2, y: "c" }] }), 'rows[2]{x,y}:\n  1,"a,b"\n  2,c');
  assert.equal(encodeToon({ o: { k: [] } }), "o:\n  k[0]:");
  assert.equal(encodeToon({ mixed: [{ a: 1 }, { b: [1, 2] }] }), "mixed[2]:\n  - a: 1\n  - b[2]: 1,2");
  assert.equal(encodeToon({ s: 'say "hi"\nnow' }), 's: "say \\"hi\\"\\nnow"');
  assert.equal(encodeToon({ skip: undefined, n: Number.NaN }), "n: null");
  for (const s of ["", " a", "true", "12", "-x", "a:b", "x#y"]) assert.equal(needsQuotes(s), true, s);
  for (const s of ["hello world", "Photosynthesis"]) assert.equal(needsQuotes(s), false, s);
  assert.equal(toonTable("rows", ["n", "m"], [{ n: { id: "a" }, m: 1 }]), 'rows[1]{n,m}:\n  "{\\"id\\":\\"a\\"}",1');
  const onto = describeOntology(record());
  assert.match(onto, /^topics\[5\]\{label,origin,status,definition\}:/);
  assert.match(onto, /relations\[4\]\{from,type,to\}:/);
  assert.ok(onto.includes('"Light, \\"energy\\""'), "values with commas and quotes are quoted");
  console.log("  PASS: TOON encoder and the TOON ontology given to the learning path model.");
}

// 2. Read-only scan ignores strings and comments.
{
  assert.equal(findWriteClause("MATCH (n:Term) RETURN n.label"), null);
  assert.equal(findWriteClause("MATCH (n) WHERE n.label = 'CREATE or DELETE' RETURN n"), null, "words inside strings do not count");
  assert.equal(findWriteClause("MATCH (n) RETURN n.`set` AS x // DELETE everything"), null, "quoted names and comments do not count");
  assert.equal(findWriteClause("MATCH (n) RETURN n /* hide */ DETACH DELETE n"), "DELETE");
  assert.equal(findWriteClause("match (n) set n.x = 1"), "SET");
  assert.equal(findWriteClause("MATCH (n) WITH n CALL { CREATE (:X) } RETURN 1"), "CREATE");
  assert.equal(findWriteClause("MERGE (:X)"), "MERGE");
  assert.equal(findWriteClause("MATCH (n) RETURN n.offset, n.created"), null, "parts of other words do not count");
  assert.equal(findWriteClause("RETURN 'it\\'s' AS a, \"x\" AS b CREATE (:Y)"), "CREATE", "escaped quotes do not end a string early");
  assert.equal(stripLiteralsAndComments("a 'b' c").length, 7);
  assert.equal(statsShowWrite({ nodes_created: 0, properties_set: 0 }), false);
  assert.equal(statsShowWrite({ nodes_created: 1 }), true);
  console.log("  PASS: write clauses are found outside strings and comments only.");
}

// 3. Seed statements are self-contained and parameterised.
{
  const st = seedStatements(record(), "Title");
  assert.equal(st[0].query, "MATCH (n) DETACH DELETE n");
  for (const s of st) {
    assert.ok(!s.query.includes("Photosynthesis") && !s.query.includes("energy"), "no data in query text");
    if (s.query.includes("CREATE (a)-[")) assert.match(s.query, /MATCH \(a:Term \{id: row\.from\}\), \(b:Term \{id: row\.to\}\)/, "relationship inserts bind their ends again");
  }
  assert.deepEqual(Object.keys(REL_NAME).sort(), ["CAUSES", "CONTRASTS_WITH", "IS_A", "LEADS_TO", "PART_OF", "RELATED_TO", "REQUIRES", "USES"]);
  console.log("  PASS: seed statements use parameters and a fixed relation map.");
}

// 4. The mirror on the real engine.
{
  const mirror = new OntologyMirror(nodeLoader);
  await mirror.ensure(record(), "Plants");
  let q = await mirror.query("MATCH (t:Term) RETURN count(t) AS n");
  assert.equal(q.rows[0].n, 5);
  q = await mirror.query("MATCH (a:Term)-[r]->(b:Term) WHERE type(r) <> 'LEADS_TO' RETURN count(r) AS n");
  assert.equal(q.rows[0].n, 4);
  q = await mirror.query("MATCH (a:Term)-[s:LEADS_TO]->(b:Term) RETURN a.label AS from, b.label AS to, s.step AS step ORDER BY step");
  assert.deepEqual(q.rows, [{ from: "Atoms", to: "Chlorophyll", step: 1 }, { from: "Chlorophyll", to: "Glucose", step: 2 }]);
  q = await mirror.query("MATCH (t:Term)-[:MENTIONED_IN]->(s:Source) RETURN s.title AS title, s.mainTopic AS main, count(t) AS n");
  assert.deepEqual(q.rows, [{ title: "Plants", main: "Photosynthesis", n: 3 }]);
  q = await mirror.query("MATCH (t:Term {label: $l}) RETURN t.origin AS o", { l: 'Light, "energy"' });
  assert.equal(q.rows[0].o, "general", "values with quotes round-trip through parameters");
  await assert.rejects(mirror.query("MATC broken"), (e) => e instanceof MirrorError && /syntax error/.test(e.message), "engine errors surface with the engine text");
  const w = await mirror.query("CREATE (:Junk)");
  assert.equal(w.wrote, true);
  q = await mirror.query("MATCH (j:Junk) RETURN count(j) AS n");
  assert.equal(q.rows[0].n, 0, "a write that reaches the engine is undone by rebuilding from the record");
  const changed = { ...record(), updatedAt: 3, topics: [...record().topics, topic("Stomata")] };
  await mirror.ensure(changed, "Plants");
  q = await mirror.query("MATCH (t:Term) RETURN count(t) AS n");
  assert.equal(q.rows[0].n, 6, "the mirror is re-seeded when the record changes");
  await mirror.ensure({ ...record(), sessionId: "s2" }, "Other");
  q = await mirror.query("MATCH (t:Term) RETURN DISTINCT t.sessionId AS s");
  assert.deepEqual(q.rows, [{ s: "s2" }], "switching sessions replaces the mirror");
  mirror.dispose();
  console.log("  PASS: real engine: seed, read queries, parameters, engine errors, write undo, re-seed.");
}

// 4b. Centralities are written to every Term as the last seed step, and a probe ranking uses them.
{
  const mirror = new OntologyMirror(nodeLoader);
  await mirror.ensure(record(), "Plants");
  const q = await mirror.query("MATCH (t:Term) RETURN t.id AS id, t.cDegree AS degree, t.cCloseness AS closeness, t.cBetweenness AS betweenness, t.cProbeScore AS score");
  const byId = Object.fromEntries(q.rows.map((r) => [r.id, r]));
  assert.equal(q.rows.length, 5);
  assert.deepEqual(byId.photosynthesis, { id: "photosynthesis", degree: 3, closeness: 0.8, betweenness: 3, score: 1 });
  assert.deepEqual(byId.atoms, { id: "atoms", degree: 1, closeness: 0.5, betweenness: 0, score: 0 }, "a path step that repeats a relation counts once");
  mirror.dispose();
  const { selectProbeTopics, topicMetrics, computeCentralities } = await import("../extension/darshan_kgraph/core/centrality.ts");
  const top = selectProbeTopics(record());
  assert.equal(top.length, 4, "the top 80% of 5 topics, rounded up");
  assert.deepEqual([top[0].id, top[0].cProbeScore], ["photosynthesis", 1]);
  assert.ok(!top.some((m) => m.id === "light-energy"), "of the two topics that score 0, the later one in the record is left out");
  assert.deepEqual(topicMetrics(record()).find((m) => m.id === "photosynthesis"), { id: "photosynthesis", cDegree: 3, cCloseness: 0.8, cBetweenness: 3, cProbeScore: 1 }, "the same values as the mirror");
  const many = { topics: Array.from({ length: 20 }, (_, i) => topic(`T${i}`)), relations: [], path: undefined };
  assert.equal(selectProbeTopics(many).length, 8, "at most 8 topics");
  assert.equal(selectProbeTopics({ topics: [], relations: [] }).length, 0);
  assert.deepEqual(computeCentralities({ topics: [topic("A"), topic("B")], relations: [], path: undefined }).map((c) => [c.degree, c.closeness, c.betweenness]), [[0, 0, 0], [0, 0, 0]], "isolated topics score 0");
  assert.deepEqual(computeCentralities({ topics: [], relations: [] }), []);
  console.log("  PASS: cDegree, cCloseness, cBetweenness and cProbeScore are written to :Term nodes; probe topics are selected.");
}

// 5. A WebAssembly trap rebuilds the mirror and keeps the record.
{
  let generations = 0;
  let trapNext = false;
  const loader = async (g) => {
    generations += 1;
    const real = await nodeLoader(g);
    return {
      isWasmTrap: real.isWasmTrap,
      createDb() {
        const db = real.createDb();
        return { free: () => db.free(), execute(q, p) { if (trapNext && q.startsWith("MATCH (t:Term) RETURN")) { trapNext = false; throw new WebAssembly.RuntimeError("unreachable"); } return db.execute(q, p); } };
      },
    };
  };
  const mirror = new OntologyMirror(loader);
  const r = record();
  const before = JSON.stringify(r);
  await mirror.ensure(r, "Plants");
  trapNext = true;
  const q = await mirror.query("MATCH (t:Term) RETURN count(t) AS n");
  assert.equal(q.rows[0].n, 5, "the query succeeds on a new instance");
  assert.equal(generations, 2, "a new engine instance was loaded");
  assert.equal(JSON.stringify(r), before, "the record is untouched");
  console.log("  PASS: a trap loads a new engine, re-seeds from the record and retries once.");
}

// 6. The tools.
{
  const mirror = new OntologyMirror(nodeLoader);
  const session = { sessionId: "s1", title: "Plants", record: record() };
  const deps = { getSession: async () => session, mirror };
  const summary = await executeKgraphTool(SUMMARY_TOOL, {}, deps);
  assert.match(summary, /^ontologySummary:\n  mainTopic: Photosynthesis/);
  assert.match(summary, /missedPrior\[1\]: Atoms/);
  assert.match(summary, /learningPath\[2\]\{from,to\}:/);
  const rows = await executeKgraphTool(QUERY_TOOL, { query: "MATCH (t:Term) WHERE t.status = $s RETURN t.label AS label ORDER BY label", params: { s: "covered" } }, deps);
  assert.equal(rows, "rows[2]{label}:\n  Chlorophyll\n  Photosynthesis");
  const nodes = await executeKgraphTool(QUERY_TOOL, { query: "MATCH (t:Term {id: 'atoms'}) RETURN t" }, deps);
  assert.match(nodes, /^rows\[1\]\{t\}:\n  "\{/, "nodes become property maps");
  assert.ok(nodes.includes("missed_prior") && !nodes.includes('\\"kind\\"'));
  assert.deepEqual(await executeKgraphTool(QUERY_TOOL, { query: "MATCH (n) DETACH DELETE n" }, deps), { error: "This tool is read-only: the query contains DELETE." });
  assert.match((await executeKgraphTool(QUERY_TOOL, { query: "RETURN nope(" }, deps)).error, /syntax error|parse/i);
  assert.match((await executeKgraphTool(QUERY_TOOL, {}, deps)).error, /Give "query"/);
  assert.match((await executeKgraphTool(QUERY_TOOL, { query: "x".repeat(2001) }, deps)).error, /longer than 2000/);
  const none = { getSession: async () => ({ ...session, record: null }), mirror };
  assert.equal(await executeKgraphTool(SUMMARY_TOOL, {}, none), `result: ${NO_ONTOLOGY}`);
  assert.equal(await executeKgraphTool(QUERY_TOOL, { query: "RETURN 1" }, none), `result: ${NO_ONTOLOGY}`);
  const many = Array.from({ length: 150 }, (_, i) => ({ n: i }));
  assert.match(rowsToToon(["n"], many), /^rows\[100\]\{n\}:[\s\S]*note: showing 100 of 150 rows/);
  mirror.dispose();

  const block = ontologyContextBlock(record());
  assert.match(block[0], /Session Ontology Context \(TOON/);
  assert.match(block[1], /^ontologySummary:/);
  assert.match(block[2], /Missed prior topics/);
  console.log("  PASS: summary and query tools answer in TOON, refuse writes, report errors and missing ontologies.");
}

// 7. Registry wiring.
{
  const names = (t) => t.map((x) => x.name);
  assert.ok(!names(buildAgentTools({})).some(isKgraphTool), "not offered without an ontology");
  const offered = buildAgentTools({ hasOntology: true });
  assert.ok(names(offered).includes(QUERY_TOOL) && names(offered).includes(SUMMARY_TOOL));
  assert.ok(offered.filter((t) => isKgraphTool(t.name)).every((t) => t.source === "builtin" && t.annotations.readOnlyHint === true));
  assert.equal(routeTool(QUERY_TOOL, null), "kgraph");
  assert.equal(routeTool(QUERY_TOOL, 3), "page", "a page tool with the same name stays a page tool");
  const got = await executeRouted({ name: SUMMARY_TOOL, args: {}, frameId: null, settings: {}, runPage: async () => "page", runKgraph: async (n) => `ran ${n}` });
  assert.equal(got, `ran ${SUMMARY_TOOL}`);
  await assert.rejects(executeRouted({ name: SUMMARY_TOOL, args: {}, frameId: null, settings: {}, runPage: async () => "page" }), /not available/);
  assert.equal(getKgraphTools().length, 2);
  console.log("  PASS: tools are offered only with an ontology and routed to the kgraph runner.");
}

// 8. Packaging, CSP and the stale-build check.
{
  for (const f of ["relate.js", "relate_bg.wasm", "trap.js"]) assert.ok(existsSync(`extension/dist/relate/${f}`), `dist/relate/${f} ships in the package`);
  const optionsJs = readFileSync("extension/dist/options.js", "utf8");
  const sidebarJs = readFileSync("extension/dist/sidebar.js", "utf8");
  assert.ok(!optionsJs.includes("relatedb_execute") && !sidebarJs.includes("relatedb_execute"), "the engine is not bundled into page scripts");
  assert.ok(sidebarJs.includes("dist/relate/"), "the side panel loads the engine at run time");
  const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
  const csp = manifest.content_security_policy.extension_pages;
  assert.match(csp, /^script-src 'self' 'wasm-unsafe-eval'; object-src 'none';/, "only wasm-unsafe-eval was added");
  assert.equal(csp.split(";")[0], "script-src 'self' 'wasm-unsafe-eval'", "scripts only from the package; no inline or remote code");
  const svg = readFileSync("extension/darshan_kgraph/view/renderers/svg.ts", "utf8");
  assert.ok(!svg.includes('setAttribute("style"'), "no inline style attributes (CSP)");

  assert.deepEqual(builtHashes(), {}, "outside a build there are no hashes");
  const html = "<html>v2</html>";
  const hash = await sha256Hex("<html>v1</html>");
  assert.equal(await isStale("options.html", async () => html, { "options.html": hash }), true);
  assert.equal(await isStale("options.html", async () => "<html>v1</html>", { "options.html": hash }), false);
  assert.equal(await isStale("options.html", async () => { throw new Error("x"); }, { "options.html": hash }), false, "a failed read never blocks the page");
  assert.ok(optionsJs.includes(await sha256Hex(readFileSync("extension/options.html", "utf8"))), "the options bundle carries the hash of the current options.html");
  console.log("  PASS: engine shipped but not bundled, CSP change limited to wasm-unsafe-eval, stale-build check.");
}

console.log("\nALL RELATEDB AND TOOL TESTS PASSED!");
