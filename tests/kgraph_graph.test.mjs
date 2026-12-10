import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";

import { buildModel, defaultFilters, hasPath, topicDetails, neighborIds, pathNumbers, stepText } from "../extension/darshan_kgraph/view/model.ts";
import { ringsLayout } from "../extension/darshan_kgraph/view/layouts/rings.ts";
import { forceLayout } from "../extension/darshan_kgraph/view/layouts/force.ts";
import { layouts, features, resolveId, resolveFeatures } from "../extension/darshan_kgraph/view/registry.ts";
import { registerDefaults } from "../extension/darshan_kgraph/view/defaults.ts";
import { nextInCycle, keyIntent } from "../extension/darshan_kgraph/view/nav.ts";
import { createSvgRenderer, edgePath, edgeMidpoint, parallelOffsets, shortLabel, nodeAriaLabel } from "../extension/darshan_kgraph/view/renderers/svg.ts";
import { EDGE_STYLES, topicRadius } from "../extension/darshan_kgraph/view/styles.ts";
import { MAX_TOPICS, MAX_RELATIONS } from "../extension/darshan_kgraph/core/limits.ts";
import { validateRecord } from "../extension/darshan_kgraph/core/record.ts";

console.log("Running graph view tests...\n");

const topic = (label, origin = "session", extra = {}) => ({ id: label.toLowerCase().replace(/ /g, "-"), label, definition: `${label} def`, origin, ...extra });
const rel = (from, type, to, origin = "session") => ({ id: `${from}|${type}|${to}`, from, to, type, origin, evidence: `${from} ${type} ${to}.` });
const record = () => ({
  version: 1, sessionId: "s", mainTopic: "photosynthesis", createdAt: 1, updatedAt: 2,
  topics: [
    topic("Photosynthesis", "session", { status: "covered" }),
    topic("Chlorophyll", "session", { status: "covered" }),
    topic("Glucose", "session", { status: "cover_next" }),
    topic("Atoms", "general", { status: "missed_prior", onPath: true }),
    topic("Light Energy", "general"),
  ],
  relations: [rel("chlorophyll", "PART_OF", "photosynthesis"), rel("photosynthesis", "REQUIRES", "light-energy", "general"), rel("photosynthesis", "CAUSES", "glucose")],
  path: { steps: [{ from: "atoms", to: "chlorophyll" }, { from: "chlorophyll", to: "glucose" }], generatedAt: 5, readsChat: false },
});
const big = () => {
  const topics = Array.from({ length: MAX_TOPICS }, (_, i) => topic(`Topic ${String(i).padStart(2, "0")}`, i % 4 === 3 ? "general" : "session", { status: ["covered", "missed_prior", "cover_next"][i % 3] }));
  const relations = [];
  const types = ["REQUIRES", "USES", "IS_A", "PART_OF", "CAUSES", "CONTRASTS_WITH", "RELATED_TO"];
  for (let i = 0; relations.length < MAX_RELATIONS; i++) {
    const a = topics[i % MAX_TOPICS].id, b = topics[(i * 7 + 3 + Math.floor(i / MAX_TOPICS)) % MAX_TOPICS].id;
    const type = types[i % types.length];
    const id = `${a}|${type}|${b}`;
    if (a !== b && !relations.some((r) => r.id === id)) relations.push({ id, from: a, to: b, type, origin: "session", evidence: "e" });
    if (i > 5000) break;
  }
  return { version: 1, sessionId: "big", mainTopic: topics[0].id, topics, relations, createdAt: 1, updatedAt: 2 };
};

// 1. Models and filters.
{
  const r = record();
  const o = buildModel(r, "ontology", defaultFilters());
  assert.equal(o.nodes.length, 5);
  assert.equal(o.edges.length, 3);
  const p = buildModel(r, "path", defaultFilters());
  assert.deepEqual(p.nodes.map((n) => n.id).sort(), ["atoms", "chlorophyll", "glucose", "photosynthesis"], "path view shows topics with a status");
  assert.deepEqual(p.edges.map((e) => e.type), ["LEADS_TO", "LEADS_TO"], "path view draws the steps");
  const f = defaultFilters();
  f.origins = ["session"];
  const s = buildModel(r, "ontology", f);
  assert.ok(s.nodes.every((n) => n.origin === "session"));
  assert.ok(s.edges.every((e) => s.nodes.some((n) => n.id === e.from) && s.nodes.some((n) => n.id === e.to)), "no edge outlives its end");
  const f2 = defaultFilters();
  f2.relationTypes = ["PART_OF"];
  assert.equal(buildModel(r, "ontology", f2).edges.length, 1);
  const f3 = defaultFilters();
  f3.statuses = ["covered"];
  assert.deepEqual(buildModel(r, "ontology", f3).nodes.map((n) => n.id).sort(), ["chlorophyll", "photosynthesis"]);
  assert.equal(hasPath(r), true);
  assert.equal(hasPath({ ...r, path: undefined }), false);
  assert.deepEqual(neighborIds(o, "photosynthesis"), ["chlorophyll", "glucose", "light-energy"]);
  const d = topicDetails(r, "atoms");
  assert.equal(d.addedByPath, true);
  assert.equal(d.statusText, "Missed prior");
  assert.equal(topicDetails(r, "photosynthesis").relations.length, 3);
  assert.equal(topicDetails(r, "photosynthesis").relations[0].direction, "in");
  // Importance is the cProbeScore of the saved record, so a filter does not change it.
  const importance = new Map(o.nodes.map((n) => [n.id, n.importance]));
  assert.ok([...importance.values()].every((v) => v >= 0 && v <= 1));
  assert.ok(new Set(importance.values()).size > 1, "topics differ in importance");
  assert.equal(topicDetails(r, "photosynthesis").importance, importance.get("photosynthesis"));
  assert.equal(buildModel(r, "ontology", f3).nodes.find((n) => n.id === "photosynthesis").importance, importance.get("photosynthesis"));
  assert.equal(topicRadius(0.5), 18);
  assert.equal(topicRadius(0), 15);
  assert.equal(topicRadius(1), 21);
  assert.equal(topicRadius(undefined), 18);
  console.log("  PASS: ontology and path views, filters, neighbours and details.");
}

// 2. Layouts are deterministic and keep topics apart.
{
  const model = buildModel(big(), "ontology", defaultFilters());
  for (const [name, run] of [["rings", ringsLayout], ["force", forceLayout]]) {
    const a = run(model), b = run(buildModel(big(), "ontology", defaultFilters()));
    assert.equal(JSON.stringify([...a]), JSON.stringify([...b]), `${name} is deterministic`);
    assert.equal(a.size, model.nodes.length);
    const pts = [...a.values()];
    let min = Infinity;
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) min = Math.min(min, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y));
    assert.ok(min > 36, `${name}: topics do not overlap (closest ${min.toFixed(1)})`);
    assert.ok(pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  }
  const centre = ringsLayout(buildModel(record(), "ontology", defaultFilters())).get("photosynthesis");
  assert.deepEqual(centre, { x: 0, y: 0 }, "main topic is the centre of the rings");
  assert.equal(forceLayout({ nodes: [], edges: [] }).size, 0);
  console.log("  PASS: Rings and Force are deterministic and do not overlap topics.");
}

// 3. Registry.
{
  registerDefaults();
  registerDefaults();
  assert.deepEqual(layouts.list().map((l) => l.id).slice(0, 2), ["rings", "force"]);
  layouts.register({ id: "grid", label: "Grid", run: () => new Map() });
  assert.ok(layouts.list().some((l) => l.id === "grid"), "a new layout appears in the list the page reads");
  assert.equal(resolveId("gone", layouts.list(), "rings"), "rings");
  assert.equal(resolveId("force", layouts.list(), "rings"), "force");
  assert.equal(resolveId(undefined, [], "rings"), "rings");
  assert.deepEqual(resolveFeatures({ interactive: false, junk: true }), { interactive: false, statusColours: true, showShortcuts: false });
  assert.ok(features.list().length >= 3);
  console.log("  PASS: registries list new entries; unknown saved ids fall back.");
}

// 4. Keyboard rules.
{
  assert.equal(nextInCycle(["a", "b", "c"], "c", 1), "a");
  assert.equal(nextInCycle(["a", "b", "c"], "a", -1), "c");
  assert.equal(nextInCycle(["a", "b"], null, 1), "a");
  assert.equal(nextInCycle([], null, 1), null);
  const model = buildModel(record(), "ontology", defaultFilters());
  const ctx = (o) => ({ model, cursorId: "photosynthesis", anchorId: null, ...o });
  assert.deepEqual(keyIntent("Enter", ctx({})), { type: "anchor", id: "photosynthesis" });
  assert.deepEqual(keyIntent("Enter", ctx({ anchorId: "photosynthesis" })), { type: "anchor", id: null });
  assert.deepEqual(keyIntent(" ", ctx({})), { type: "select", id: "photosynthesis" });
  assert.deepEqual(keyIntent("Escape", ctx({ anchorId: "glucose" })), { type: "anchor", id: null });
  assert.equal(keyIntent("Escape", ctx({})), null);
  assert.equal(keyIntent("x", ctx({})), null);
  // Without an anchor the arrows visit every topic; with one they stay among the related topics.
  assert.deepEqual(keyIntent("ArrowRight", ctx({ cursorId: "atoms" })), { type: "cursor", id: "chlorophyll" });
  const related = keyIntent("ArrowRight", ctx({ anchorId: "photosynthesis", cursorId: "photosynthesis" }));
  assert.deepEqual(related, { type: "cursor", id: "chlorophyll" });
  assert.deepEqual(keyIntent("ArrowLeft", ctx({ anchorId: "photosynthesis", cursorId: "photosynthesis" })), { type: "cursor", id: "light-energy" });
  console.log("  PASS: Enter, Space, Escape and arrow rules.");
}

// 5. SVG renderer: plain text only, roving focus, keyboard, shape and badge cues.
{
  const { document } = parseHTML("<!doctype html><html><body><div id='h'></div></body></html>");
  const host = document.getElementById("h");
  const events = [];
  const handlers = { onSelect: (id) => events.push(["select", id]), onAnchor: (id) => events.push(["anchor", id]), onCursor: (id) => events.push(["cursor", id]) };
  const evil = record();
  evil.topics[1].label = '<img src=x onerror=alert(1)>Chlorophyll';
  evil.topics[1].id = "evil";
  evil.relations = [{ ...rel("evil", "PART_OF", "photosynthesis"), evidence: "<script>alert(2)</script>" }];
  evil.path.steps = [];
  const model = buildModel(evil, "ontology", defaultFilters());
  const renderer = createSvgRenderer(host, handlers);
  const scene = { model, positions: ringsLayout(model), view: "ontology", selectedId: "photosynthesis", anchorId: null, cursorId: null, features: { interactive: true, statusColours: true, showShortcuts: false }, zoom: 1, restoreFocus: false };
  renderer.render(scene);
  const svg = host.querySelector("svg");
  assert.equal(svg.querySelectorAll("img, script").length, 0, "model text never becomes markup");
  assert.ok(svg.textContent.includes("<img src=x onerror=alert(1)>") || svg.textContent.includes("<img src=x onerr"), "it is drawn as text");
  assert.ok(svg.textContent.includes("<script>alert(2)</script>"), "evidence is plain text in the tooltip");
  const nodes = [...svg.querySelectorAll(".kg-node")];
  assert.equal(nodes.length, model.nodes.length);
  assert.equal(nodes.filter((n) => n.getAttribute("tabindex") === "0").length, 1, "one roving tab stop");
  assert.equal(nodes.find((n) => n.getAttribute("data-id") === "photosynthesis").getAttribute("tabindex"), "0", "the selected topic is the tab stop");
  const radii = new Set([...svg.querySelectorAll("circle.kg-shape")].map((c) => c.getAttribute("r")));
  assert.ok(radii.size > 1 && [...radii].every((v) => v >= 15 && v <= 21), "node size follows importance, within 15 to 21");
  assert.equal(svg.querySelectorAll("circle.kg-shape").length, model.nodes.filter((n) => n.origin === "session").length, "session topics are circles");
  assert.equal(svg.querySelectorAll("rect.kg-shape").length, model.nodes.filter((n) => n.origin === "general").length, "general topics are squares");
  assert.deepEqual([...svg.querySelectorAll(".kg-badge")].map((b) => b.textContent).sort(), ["C", "C", "M", "N"], "status letters give a cue without colour");
  assert.match(svg.getAttribute("style"), /width:100%;height:100%/, "at 100% the drawing fits its box");
  assert.equal(svg.getAttribute("preserveAspectRatio"), "xMidYMid meet");
  assert.ok(svg.querySelector(".kg-main-topic"), "the main topic is marked");
  assert.ok(svg.querySelector(".kg-tone-covered") && svg.querySelector(".kg-tone-plain"), "theme tone classes, no inline colours");
  assert.equal(svg.querySelectorAll("[fill^='var(']").length, 0);
  assert.ok(svg.querySelectorAll(".kg-edge-lit").length > 0, "relations of the selected topic are highlighted");
  const edgeGroups = [...svg.querySelectorAll(".kg-edge-g")];
  assert.equal(edgeGroups.length, model.edges.length);
  for (const g of edgeGroups) {
    assert.ok(g.querySelector(".kg-edge-hit"), "each relation has a wide hover area");
    assert.ok(g.querySelector(".kg-edge-label").textContent.length > 0, "each relation has a name label for hover");
  }
  assert.equal(edgeGroups[0].querySelector(".kg-edge-label").textContent, "part of");
  assert.equal(svg.querySelectorAll("path.kg-edge").length, model.edges.length);
  assert.match(nodes[0].getAttribute("aria-label"), /topic, .*relation/);

  const click = (node, type, init = {}) => { const e = new document.defaultView.Event(type, { bubbles: true, cancelable: true }); Object.assign(e, init); node.dispatchEvent(e); return e; };
  const node = nodes.find((n) => n.getAttribute("data-id") === "photosynthesis");
  click(node, "keydown", { key: "Enter" });
  click(node, "keydown", { key: " " });
  click(node, "keydown", { key: "ArrowRight" });
  click(node, "click");
  assert.deepEqual(events, [["anchor", "photosynthesis"], ["select", "photosynthesis"], ["cursor", "atoms"], ["cursor", "photosynthesis"], ["select", "photosynthesis"]]);

  events.length = 0;
  renderer.render({ ...scene, anchorId: "photosynthesis", features: { ...scene.features, interactive: false } });
  const still = host.querySelector("svg");
  assert.equal(still.querySelectorAll("[tabindex]").length, 0, "Interactive off: nothing to tab to");
  click(still.querySelector(".kg-node"), "click");
  click(still.querySelector(".kg-node"), "keydown", { key: "Enter" });
  assert.equal(events.length, 0, "Interactive off: no handlers act");
  renderer.destroy();
  assert.equal(host.childNodes.length, 0);
  console.log("  PASS: SVG draws text safely, one tab stop, cues beyond colour, keyboard and Interactive switch.");
}

// 6. Drawing a full session is quick.
{
  const { document } = parseHTML("<!doctype html><html><body><div id='h'></div></body></html>");
  const host = document.getElementById("h");
  const r = big();
  assert.ok(validateRecord(r).ok && r.relations.length === MAX_RELATIONS);
  for (const run of [ringsLayout, forceLayout]) {
    const t0 = performance.now();
    const model = buildModel(r, "ontology", defaultFilters());
    const renderer = createSvgRenderer(host, { onSelect() {}, onAnchor() {}, onCursor() {} });
    renderer.render({ model, positions: run(model), view: "ontology", selectedId: null, anchorId: null, cursorId: null, features: { interactive: true, statusColours: true }, zoom: 1, restoreFocus: false });
    const ms = performance.now() - t0;
    assert.ok(ms < 1000, `30 topics and 150 relations draw in ${ms.toFixed(0)} ms`);
  }
  console.log("  PASS: 30 topics and 150 relations draw in well under a second.");
}

// 7. Geometry helpers and distinct edge styles.
{
  assert.match(edgePath({ x: 0, y: 0 }, { x: 100, y: 0 }), /^M\d+(\.\d)?,0 L/);
  assert.match(edgePath({ x: 0, y: 0 }, { x: 100, y: 0 }, 20), / Q/);
  const o = parallelOffsets([{ id: "1", from: "a", to: "b" }, { id: "2", from: "b", to: "a" }, { id: "3", from: "a", to: "c" }]);
  const A = { x: 0, y: 0 }, B = { x: 100, y: 0 };
  const ctrl = (d) => d.match(/Q([-\d.]+),([-\d.]+)/);
  const ab = ctrl(edgePath(A, B, o.get("1"))), ba = ctrl(edgePath(B, A, o.get("2")));
  assert.notEqual(ab[2], ba[2], "edges in opposite directions bend to different sides");
  assert.equal(o.get("3"), 0);
  assert.deepEqual(edgeMidpoint({ x: 0, y: 0 }, { x: 100, y: 40 }), { x: 50, y: 20 });
  const bent = edgeMidpoint({ x: 0, y: 0 }, { x: 100, y: 0 }, 20);
  assert.equal(bent.x, 50);
  assert.equal(bent.y, 20, "a bent edge's label sits on the curve");
  assert.equal(shortLabel("x".repeat(40)).length, 24);
  assert.match(nodeAriaLabel({ id: "a", label: "A", definition: "", origin: "general", status: "cover_next" }, 1), /^A, general knowledge topic, Cover next, 1 relation$/);
  const signatures = Object.values(EDGE_STYLES).map((s) => `${s.dash}|${s.width}|${s.marker}`);
  assert.equal(new Set(signatures).size, signatures.length, "every relation type has its own line style");
  console.log("  PASS: edge geometry and distinct relation styles.");
}

// 8. Contrast (WCAG 2.1 AA) in every theme.
{
  const css = readFileSync("extension/styles.css", "utf8");
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const themes = {};
  for (const m of css.matchAll(/(?:^|\n)(?::root,\s*\n)?\[data-theme="(\w+)"\]\s*\{([^}]*)\}/g)) {
    const vars = Object.fromEntries([...m[2].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((x) => [x[1], x[2]]));
    themes[m[1]] = vars;
  }
  assert.ok(Object.keys(themes).length >= 6, "all themes found");
  const block = (sel) => Object.fromEntries([...css.match(new RegExp(sel.replace(/[.[\]"=]/g, "\\$&") + "\\s*\\{([^}]*)\\}"))[1].matchAll(/--kg-([\w-]+):\s*(#[0-9a-fA-F]{6}|\d+%)/g)].map((x) => [x[1], x[2]]));
  const darkPal = block(".kg-root");
  const lightPal = { ...darkPal, ...block('[data-theme="light"] .kg-root') };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  // color-mix(in srgb, a p%, b): straight interpolation of the sRGB channels.
  const mix = (a, b, p) => "#" + hex(a).map((v, i) => Math.round(v * p + hex(b)[i] * (1 - p)).toString(16).padStart(2, "0")).join("");
  for (const [name, t] of Object.entries(themes)) {
    // darshan is a light theme with its own graph palette.
    const pal = name === "light" ? lightPal : name === "darshan" ? { ...darkPal, ...block('[data-theme="darshan"] .kg-root') } : darkPal;
    const p = parseInt(pal["fill-mix"], 10) / 100;
    assert.ok(ratio(t.text, t.panel) >= 4.5, `${name}: label text on the graph background`);
    assert.ok(ratio(t.muted, t.panel) >= 3, `${name}: relation lines on the graph background`);
    assert.ok(ratio(t.accent, t.panel) >= 3, `${name}: highlighted relations and plain topic outlines`);
    for (const s of ["covered", "missed", "next", "unknown"]) {
      const fill = mix(pal[s], t.panel, p);
      assert.ok(ratio(pal[s], fill) >= 4.5, `${name}: ${s} letter on its topic fill (${ratio(pal[s], fill).toFixed(2)})`);
      assert.ok(ratio(pal[s], t.panel) >= 3, `${name}: ${s} outline on the graph background`);
    }
  }
  // Session cluster tones: the letter on the node fill, and the outline on the graph background.
  const svTones = (sel) => Object.fromEntries([...css.match(new RegExp("(?:^|\\n)" + sel.replace(/[.[\]"=]/g, "\\$&") + "\\s*\\{([^}]*--sv-c0[^}]*)\\}"))[1].matchAll(/--sv-(c\d):\s*(#[0-9a-fA-F]{6})/g)].map((x) => [x[1], x[2]]));
  const svDark = svTones(".sv-root");
  const svLight = svTones('[data-theme="light"] .sv-root');
  const svDarshan = svTones('[data-theme="darshan"] .sv-root');
  assert.equal(Object.keys(svDark).length, 8);
  assert.equal(Object.keys(svLight).length, 8);
  assert.equal(Object.keys(svDarshan).length, 8);
  const weak = [];
  for (const [name, t] of Object.entries(themes)) {
    const isLight = name === "light" || name === "darshan";
    const pal = name === "darshan" ? svDarshan : isLight ? svLight : svDark;
    const p = parseInt((isLight ? lightPal : darkPal)["fill-mix"], 10) / 100;
    for (const [k, c] of Object.entries(pal)) {
      const onFill = ratio(c, mix(c, t.panel, p));
      if (onFill < 4.5 || ratio(c, t.panel) < 4.5) weak.push(`${name} ${k} ${c}: ${onFill.toFixed(2)} on fill, ${ratio(c, t.panel).toFixed(2)} on background`);
    }
  }
  assert.deepEqual(weak, [], "cluster letters reach 4.5:1 on the node fill and on the graph background");
  // The selected session row on the Sessions tab: text on the accent tint, and the accent border.
  assert.match(css, /\.session-item\[aria-selected="true"\]:hover \{[^}]*border-color: var\(--accent\); background: color-mix\(in srgb, var\(--accent\) 14%, transparent\)/, "the selected row keeps its highlight on and off hover");
  for (const [name, t] of Object.entries(themes)) {
    const tint = mix(t.accent, t.panel, 0.14);
    assert.ok(ratio(t.text, tint) >= 4.5, `${name}: selected session text on its tint (${ratio(t.text, tint).toFixed(2)})`);
    assert.ok(ratio(t.accent, t.panel) >= 3, `${name}: selected session border`);
  }
  console.log("  PASS: label, line and status-letter contrast in every theme.");
}

// 9. Unknown unknowns in the view, and 1..N numbers on the learning path.
{
  const r = record();
  r.topics.push(topic("Light Saturation", "general", { status: "unknown_unknown", onPath: true, why: "Nobody mentions that light stops helping." }));
  r.path.steps.push({ from: "glucose", to: "light-saturation" });
  const f = defaultFilters();
  assert.ok(f.statuses.includes("unknown_unknown"), "the status filter offers unknown unknowns");
  f.statuses = ["unknown_unknown"];
  assert.deepEqual(buildModel(r, "ontology", f).nodes.map((n) => n.id), ["light-saturation"]);
  const d = topicDetails(r, "light-saturation");
  assert.equal(d.why, "Nobody mentions that light stops helping.");
  assert.equal(d.statusText, "Unknown unknown");

  const numbers = pathNumbers(r);
  for (const s of r.path.steps) assert.ok(numbers.get(s.from) < numbers.get(s.to), `${s.from} is numbered before ${s.to}`);
  const shuffled = { ...r, path: { ...r.path, steps: [...r.path.steps].reverse() } };
  assert.deepEqual([...pathNumbers(shuffled)], [...numbers], "numbering does not depend on the order of the saved steps");
  assert.equal(numbers.get("atoms"), 1, "the missed prior topic is the suggested start");
  const N = numbers.size;
  assert.equal(stepText(1, N), `Step 1 of ${N} (Suggested start)`);
  assert.equal(stepText(N, N), `Step ${N} of ${N} (Suggested end)`);
  assert.equal(stepText(2, N), `Step 2 of ${N}`);
  assert.match(topicDetails(r, "atoms").stepText, /Step 1 of \d+ \(Suggested start\)/);
  const lone = { ...r, topics: [...r.topics, topic("Stomata", "session", { status: "covered" })] };
  const loneNumbers = pathNumbers(lone);
  assert.ok(loneNumbers.get("stomata") > 0, "a topic with a status but no step is numbered too");
  assert.equal(loneNumbers.size, buildModel(lone, "path", defaultFilters()).nodes.length, "every node of the Learning path view has a number");
  for (const s of lone.path.steps) assert.ok(loneNumbers.get(s.from) < loneNumbers.get(s.to), "steps still go from lower to higher");

  const { document } = parseHTML("<!doctype html><div id='h'></div>");
  const host = document.getElementById("h");
  const model = buildModel(r, "path", defaultFilters());
  assert.equal(model.stepCount, N);
  const renderer = createSvgRenderer(host, { onSelect() {}, onAnchor() {}, onCursor() {} });
  renderer.render({ model, positions: ringsLayout(model), view: "path", selectedId: null, anchorId: null, cursorId: null, features: { interactive: true, statusColours: true }, zoom: 1, restoreFocus: false });
  const svg = host.querySelector("svg");
  const uu = svg.querySelector('[data-id="light-saturation"]');
  assert.ok(uu.getAttribute("class").includes("kg-tone-unknown_unknown"), "a distinct tone class (dashed outline in CSS)");
  assert.equal(uu.querySelector(".kg-badge").textContent, "?", "the ? letter");
  assert.deepEqual([...svg.querySelectorAll(".kg-step-num")].map((t) => Number(t.textContent)).sort((a, b) => a - b), Array.from({ length: N }, (_, k) => k + 1), "every node shows its 1..N number");
  assert.match(svg.querySelector('[data-id="atoms"]').getAttribute("aria-label"), /Step 1 of \d+ \(Suggested start\)/);
  const last = [...numbers].find(([, n]) => n === N)[0];
  assert.match(svg.querySelector(`[data-id="${last}"]`).getAttribute("aria-label"), new RegExp(`Step ${N} of ${N} \\(Suggested end\\)`));
  assert.ok(svg.querySelector(".kg-step-start") && svg.querySelector(".kg-step-end"));
  renderer.render({ model: buildModel(r, "ontology", defaultFilters()), positions: ringsLayout(buildModel(r, "ontology", defaultFilters())), view: "ontology", selectedId: null, anchorId: null, cursorId: null, features: { interactive: true, statusColours: true }, zoom: 1, restoreFocus: false });
  assert.equal(host.querySelectorAll(".kg-step-num").length, 0, "numbers only in the Learning path view");
  const css = readFileSync("extension/styles.css", "utf8");
  assert.match(css, /\.kg-tone-unknown_unknown \.kg-shape \{ stroke-dasharray/);
  console.log("  PASS: unknown unknowns have a tone, ? letter, dashed outline, filter and why; path nodes show 1..N with start and end.");
}

console.log("\nALL GRAPH VIEW TESTS PASSED!");
