// The Session view tab: a graph of all sessions (live and archived) and a read-only screen for one session.
// Nothing here changes or deletes a session or the archive. The one write is Re-evaluate clusters, which sets
// only the cluster number (cCluster) on the session profiles.
import { clusteringBusy, reclusterSessions } from "../clusters.ts";
import { clusterLetter, clusterWords } from "../core/cluster.ts";
import { ARCHIVE_CHANNEL, pageArchive } from "../archive/shared.ts";
import { loadPastSettings } from "../past-settings.ts";
import { loadSessionRecord, loadViewData } from "../session-view/data.ts";
import { clusterSizes, clusterTone, pickSessions, sessionDetails, sessionLinks, toLayoutModel, type SessionLink, type SessionNode } from "../session-view/model.ts";
import { createSessionRenderer, type SessionScene } from "../session-view/renderer.ts";
import { createSessionStore, type SessionStore } from "../store/session-store.ts";
import { DEFAULT_LAYOUT, DEFAULT_RENDERER, registerDefaults } from "../view/defaults.ts";
import { buildModel, defaultFilters, hasPath, sortNodes, topicDetails } from "../view/model.ts";
import { layouts, renderers, resolveId } from "../view/registry.ts";
import { EDGE_STYLES, STATUS_INFO } from "../view/styles.ts";
import type { GraphRenderer, ViewKind } from "../view/types.ts";
import type { OntologyRecord, RelationType } from "../core/types.ts";
import { optionsBus } from "./bus.ts";
import { nextTabIndex } from "./page-tabs.ts";

const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3];

function must<T extends HTMLElement>(doc: Document, id: string): T {
  const node = doc.getElementById(id);
  if (!node) throw new Error(`Missing #${id} in options.html`);
  return node as T;
}

/** Zoom buttons and Expand for one graph box. Expand fills the window with the box; Exit or Escape returns. */
function zoomControls(doc: Document, prefix: string, onChange: () => void) {
  const frame = must(doc, `${prefix}Frame`);
  const zin = must<HTMLButtonElement>(doc, `${prefix}ZoomIn`);
  const zout = must<HTMLButtonElement>(doc, `${prefix}ZoomOut`);
  const zreset = must<HTMLButtonElement>(doc, `${prefix}ZoomReset`);
  const expand = must<HTMLButtonElement>(doc, `${prefix}ExpandBtn`);
  let index = ZOOM_STEPS.indexOf(1);
  const paint = () => {
    zreset.textContent = `${Math.round(ZOOM_STEPS[index]! * 100)}%`;
    zout.disabled = index === 0;
    zin.disabled = index === ZOOM_STEPS.length - 1;
  };
  const setExpanded = (on: boolean) => {
    frame.classList.toggle("kg-expanded", on);
    expand.textContent = on ? "Exit" : "Expand";
    expand.setAttribute("aria-pressed", String(on));
  };
  zin.addEventListener("click", () => ((index = Math.min(ZOOM_STEPS.length - 1, index + 1)), paint(), onChange()));
  zout.addEventListener("click", () => ((index = Math.max(0, index - 1)), paint(), onChange()));
  zreset.addEventListener("click", () => ((index = ZOOM_STEPS.indexOf(1)), paint(), onChange()));
  expand.addEventListener("click", () => setExpanded(!frame.classList.contains("kg-expanded")));
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && frame.classList.contains("kg-expanded")) setExpanded(false);
  });
  paint();
  return { zoom: () => ZOOM_STEPS[index]!, reset: () => ((index = ZOOM_STEPS.indexOf(1)), paint()), collapse: () => setExpanded(false) };
}

export function initSessionViewSection(doc: Document): void {
  registerDefaults();
  const panel = must(doc, "page-session-view");
  const allScreen = must(doc, "svAll");
  const oneScreen = must(doc, "svOne");
  const summary = must(doc, "svSummary");
  const notice = must(doc, "svNotice");
  const host = must(doc, "svHost");
  const detailsEl = must(doc, "svDetails");
  const layoutBox = must(doc, "svLayout");
  const rendererBox = must(doc, "svRenderer");
  const slider = must<HTMLInputElement>(doc, "svThreshold");
  const sliderValue = must<HTMLOutputElement>(doc, "svThresholdValue");
  const reclusterBtn = must<HTMLButtonElement>(doc, "svReclusterBtn");
  const clustersEl = must(doc, "svClusters");
  const oneTitle = must(doc, "svOneTitle");
  const oneMeta = must(doc, "svOneMeta");
  const oneNotice = must(doc, "svOneNotice");
  const oneHost = must(doc, "svOneHost");
  const oneLayoutBox = must(doc, "svOneLayout");
  const oneRendererBox = must(doc, "svOneRenderer");
  const pathOption = must(doc, "svPathOption");
  const viewRadios = [...doc.querySelectorAll<HTMLInputElement>('input[name="svView"]')];
  const backBtn = must<HTMLButtonElement>(doc, "svBack");
  const tabs = ["details", "topics", "glossary"].map((n) => ({ tab: must<HTMLButtonElement>(doc, `sv1tab-${n}`), panel: must(doc, `sv1panel-${n}`) }));

  let storePromise: Promise<SessionStore> | null = null;
  const getStore = () => (storePromise ??= createSessionStore().catch((e) => ((storePromise = null), Promise.reject(e))));
  const archive = pageArchive();

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text; // plain text only
    return n;
  };
  const segmented = (box: HTMLElement, name: string, items: { id: string; label: string }[], chosen: string, onPick: (id: string) => void) => {
    box.replaceChildren(
      ...items.map((item) => {
        const label = el("label", "kg-seg-item");
        const input = el("input");
        input.type = "radio";
        input.name = name;
        input.value = item.id;
        input.checked = item.id === chosen;
        input.addEventListener("change", () => input.checked && onPick(item.id));
        label.append(input, el("span", undefined, item.label));
        return label;
      }),
    );
  };

  // ---------------------------------------------------------------- all sessions
  let nodes: SessionNode[] = [];
  /** Every loaded session, also those left out of the drawing, for cluster sizes and words. */
  let everyNode: SessionNode[] = [];
  let links: SessionLink[] = [];
  let threshold = 0.5;
  let layoutId = DEFAULT_LAYOUT;
  const rendererId = DEFAULT_RENDERER; // the session graph has one renderer (SVG)
  let selectedId: string | null = null;
  let anchorId: string | null = null;
  let cursorId: string | null = null;
  let restoreFocus = false;
  const all = zoomControls(doc, "sv", () => drawAll());
  const sessionRenderer = createSessionRenderer(host, {
    onSelect: (id) => ((selectedId = id), drawAll()),
    onOpen: (id) => void openSession(id),
    onAnchor: (id) => ((anchorId = id), (restoreFocus = true), drawAll()),
    onCursor: (id) => ((cursorId = id), (restoreFocus = true), drawAll()),
  });

  function drawAll() {
    links = sessionLinks(nodes, threshold);
    const model = toLayoutModel(nodes, links);
    const layout = layouts.get(layoutId) ?? layouts.get(DEFAULT_LAYOUT)!;
    const scene: SessionScene = { nodes, links, model, positions: layout.run(model), selectedId, anchorId, cursorId, zoom: all.zoom(), restoreFocus, clusterSizes: clusterSizes(everyNode) };
    restoreFocus = false;
    sessionRenderer.render(scene);
    renderDetails();
    renderClusters();
  }

  /** The cluster legend: one line per cluster of two or more sessions, with its letter, size and shared words. */
  function renderClusters() {
    clustersEl.replaceChildren();
    const sizes = clusterSizes(everyNode);
    const ids = [...sizes.entries()].filter(([, size]) => size > 1).map(([id]) => id).sort((a, b) => a - b);
    if (!ids.length) return;
    const group = el("div", "kg-legend-group");
    group.append(el("span", "kg-caption", "Clusters"));
    for (const id of ids) {
      const item = el("span", `kg-legend-item sv-cluster-${clusterTone(id)}`);
      const shared = clusterWords(everyNode.filter((n) => n.cCluster === id));
      item.append(el("span", "sv-cluster-dot"), el("strong", undefined, clusterLetter(id)), el("span", undefined, `${sizes.get(id)} sessions${shared.length ? `: ${shared.join(", ")}` : ""}`));
      group.append(item);
    }
    clustersEl.append(group);
  }

  function renderDetails() {
    detailsEl.replaceChildren();
    const d = selectedId ? sessionDetails(selectedId, nodes, links) : null;
    if (!d) {
      detailsEl.append(el("p", "field-hint", nodes.length ? "Select a session in the graph to see its details." : "No sessions to show yet."));
      return;
    }
    detailsEl.append(el("h3", "kg-detail-title", d.title));
    const tags = el("div", "kg-tags");
    tags.append(el("span", "kg-tag", d.sourceText), el("span", "kg-tag", `${d.topicCount} ${d.topicCount === 1 ? "topic" : "topics"}`));
    if (d.cCluster !== undefined) {
      const size = clusterSizes(everyNode).get(d.cCluster) ?? 0;
      tags.append(el("span", `kg-tag${size > 1 ? ` sv-cluster-${clusterTone(d.cCluster)}` : ""}`, size > 1 ? `Cluster ${clusterLetter(d.cCluster)} (${size} sessions)` : "In no cluster"));
    }
    detailsEl.append(tags, el("p", "field-hint", `${d.rootAddress ? `${d.rootAddress}. ` : ""}Written ${new Date(d.writtenAt).toLocaleString()}`));
    detailsEl.append(el("h4", "kg-subhead", "Top words"), el("p", "sv-words", d.topWords.join(", ") || "none"));
    detailsEl.append(el("h4", "kg-subhead", `Linked sessions (${d.linked.length})`));
    if (!d.linked.length) detailsEl.append(el("p", "field-hint", "No session reaches the link threshold."));
    const ul = el("ul", "kg-relations");
    for (const l of d.linked) {
      const li = el("li", "kg-relation");
      const b = el("button", "kg-topic-btn", `${l.title}`);
      b.type = "button";
      b.append(el("span", "kg-topic-status", l.score.toFixed(2)));
      b.addEventListener("click", () => ((selectedId = l.key), (cursorId = l.key), drawAll()));
      li.append(b, el("div", "kg-evidence", `Shared: ${l.shared.join(", ")}`));
      ul.append(li);
    }
    detailsEl.append(ul);
    const open = el("button", undefined, "Open session");
    open.type = "button";
    open.addEventListener("click", () => void openSession(selectedId!));
    detailsEl.append(open);
  }

  async function loadAll() {
    notice.textContent = "Loading…";
    try {
      const data = await loadViewData(await getStore(), archive, optionsBus.active());
      const picked = pickSessions(data.live, data.archived, optionsBus.active());
      nodes = picked.nodes;
      everyNode = [...data.live, ...data.archived];
      if (selectedId && !nodes.some((n) => n.key === selectedId)) selectedId = null;
      const liveCount = nodes.filter((n) => n.source === "live").length;
      summary.textContent = `${liveCount} live, ${nodes.length - liveCount} archived ${nodes.length === 1 ? "session" : "sessions"}`;
      notice.textContent = [
        data.archiveProblem,
        picked.leftOut ? `${picked.leftOut} older ${picked.leftOut === 1 ? "session was" : "sessions were"} left out (at most 200 are shown).` : "",
        data.withoutOntology ? `${data.withoutOntology} saved ${data.withoutOntology === 1 ? "session has" : "sessions have"} no ontology yet and ${data.withoutOntology === 1 ? "is" : "are"} not shown.` : "",
      ]
        .filter(Boolean)
        .join(" ");
    } catch (error) {
      nodes = [];
      everyNode = [];
      notice.textContent = `The sessions could not be read: ${error instanceof Error ? error.message : "error"}`;
    }
    drawAll();
  }

  // Not while an Update or Suggest questions run is going, nor while clusters are being written.
  const runBusy = () => {
    const run = optionsBus.lastRun();
    return run !== null && ["ontology", "path", "questions"].includes(run.phase);
  };
  const paintRecluster = () => {
    reclusterBtn.disabled = runBusy() || clusteringBusy();
  };
  optionsBus.onRun(() => paintRecluster());

  reclusterBtn.addEventListener("click", async () => {
    if (runBusy() || clusteringBusy()) return;
    reclusterBtn.disabled = true;
    notice.textContent = "Re-evaluating clusters…";
    try {
      const r = await reclusterSessions(await getStore(), archive, { fresh: true });
      await loadAll();
      notice.textContent = [`Found ${r.groups} ${r.groups === 1 ? "cluster" : "clusters"} of two or more sessions among ${r.sessions} ${r.sessions === 1 ? "session" : "sessions"}.`, r.archiveProblem].filter(Boolean).join(" ");
    } catch (error) {
      notice.textContent = `Clusters were not re-evaluated: ${error instanceof Error ? error.message : "error"}`;
    } finally {
      paintRecluster();
    }
  });

  slider.addEventListener("input", () => {
    // Changes only this view; not saved.
    threshold = Number(slider.value);
    sliderValue.textContent = threshold.toFixed(2);
    drawAll();
  });

  // ---------------------------------------------------------------- one session (read-only)
  let openNode: SessionNode | null = null;
  let record: OntologyRecord | null = null;
  let view: ViewKind = "ontology";
  let oneLayoutId = DEFAULT_LAYOUT;
  let oneRendererId = DEFAULT_RENDERER;
  let topicId: string | null = null;
  let topicAnchor: string | null = null;
  let topicCursor: string | null = null;
  let topicFocus = false;
  let oneRenderer: GraphRenderer | null = null;
  let oneRenderedWith = "";
  const one = zoomControls(doc, "svOne", () => drawOne());

  function showTab(i: number) {
    tabs.forEach(({ tab, panel: p }, k) => {
      tab.setAttribute("aria-selected", String(k === i));
      tab.tabIndex = k === i ? 0 : -1;
      p.hidden = k !== i;
    });
  }
  tabs.forEach(({ tab }, i) => {
    tab.addEventListener("click", () => showTab(i));
    tab.addEventListener("keydown", (e) => {
      const next = nextTabIndex(e.key, i, tabs.length);
      if (next === null) return;
      e.preventDefault();
      showTab(next);
      tabs[next]!.tab.focus();
    });
  });

  function drawOne() {
    if (!record) return;
    const def = renderers.get(oneRendererId) ?? renderers.get(DEFAULT_RENDERER)!;
    if (!oneRenderer || oneRenderedWith !== def.id) {
      oneRenderer?.destroy();
      oneRenderer = def.create(oneHost, {
        onSelect: (id) => ((topicId = id), showTab(0), drawOne()),
        onAnchor: (id) => ((topicAnchor = id), (topicFocus = true), drawOne()),
        onCursor: (id) => ((topicCursor = id), (topicFocus = true), drawOne()),
      });
      oneRenderedWith = def.id;
    }
    const model = buildModel(record, view, defaultFilters());
    const layout = layouts.get(oneLayoutId) ?? layouts.get(DEFAULT_LAYOUT)!;
    oneRenderer.render({
      model,
      positions: layout.run(model),
      view,
      selectedId: topicId,
      anchorId: topicAnchor && model.nodes.some((n) => n.id === topicAnchor) ? topicAnchor : null,
      cursorId: topicCursor,
      features: { interactive: true, statusColours: true, showShortcuts: false },
      zoom: one.zoom(),
      restoreFocus: topicFocus,
    });
    topicFocus = false;
    renderOnePanel(model.nodes.map((n) => n.id));
  }

  function renderOnePanel(visible: string[]) {
    if (!record) return;
    const [details, topics, glossary] = tabs.map((t) => t.panel) as [HTMLElement, HTMLElement, HTMLElement];
    details.replaceChildren();
    const d = topicId ? topicDetails(record, topicId) : null;
    if (!d) details.append(el("p", "field-hint", "Select a topic in the graph or in the Topics tab."));
    else {
      details.append(el("h3", "kg-detail-title", d.label));
      const tags = el("div", "kg-tags");
      const status = record.topics.find((t) => t.id === d.id)?.status;
      tags.append(el("span", "kg-tag", d.originText), el("span", `kg-tag${status ? ` kg-tag-${status}` : ""}`, d.statusText));
      if (d.addedByPath) tags.append(el("span", "kg-tag", "Added by the learning path"));
      if (d.stepText) tags.append(el("span", "kg-tag kg-tag-step", d.stepText));
      details.append(tags, el("p", "kg-definition", d.definition || "No definition."));
      if (d.why) details.append(el("h4", "kg-subhead", "Why you might not notice it"), el("p", "kg-why", d.why));
      details.append(el("h4", "kg-subhead", `Relations (${d.relations.length})`));
      const ul = el("ul", "kg-relations");
      for (const r of d.relations) {
        const li = el("li", "kg-relation");
        const line = el("div", "kg-relation-line");
        const verb = el("span", "kg-verb", EDGE_STYLES[r.typeText as RelationType]?.label ?? r.typeText);
        if (r.direction === "out") line.append(el("span", "kg-self", d.label), verb, el("strong", undefined, r.otherLabel));
        else line.append(el("strong", undefined, r.otherLabel), verb, el("span", "kg-self", d.label));
        li.append(line);
        if (r.evidence) li.append(el("div", "kg-evidence", r.evidence));
        ul.append(li);
      }
      details.append(ul);
    }
    const byId = new Map(record.topics.map((t) => [t.id, t]));
    topics.replaceChildren();
    const list = el("ul", "kg-topic-list");
    for (const t of sortNodes(visible.map((id) => byId.get(id)!).filter(Boolean))) {
      const b = el("button", "kg-topic-btn", t.label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(t.id === topicId));
      b.prepend(el("span", `kg-dot kg-dot-${t.status ?? "none"}${t.origin === "general" ? " kg-dot-square" : ""}`));
      if (t.status) b.append(el("span", "kg-topic-status", STATUS_INFO[t.status].label));
      b.addEventListener("click", () => ((topicId = t.id), (topicCursor = t.id), showTab(0), drawOne()));
      const li = el("li");
      li.append(b);
      list.append(li);
    }
    topics.append(visible.length ? list : el("p", "field-hint", "No topics in this view."));
    glossary.replaceChildren();
    const gl = el("dl", "kg-glossary");
    for (const t of sortNodes(record.topics)) gl.append(el("dt", undefined, t.label), el("dd", undefined, t.definition || "No definition."));
    glossary.append(gl);
  }

  async function openSession(id: string) {
    const node = nodes.find((n) => n.key === id);
    if (!node) return;
    all.collapse();
    openNode = node;
    record = null;
    topicId = topicAnchor = topicCursor = null;
    view = "ontology";
    for (const r of viewRadios) r.checked = r.value === "ontology";
    one.reset();
    allScreen.hidden = true;
    oneScreen.hidden = false;
    oneTitle.textContent = node.title || "(no title)";
    oneMeta.textContent = `${node.source === "live" ? "Live" : "Archived"} session${node.rootAddress ? ` on ${node.rootAddress}` : ""}, ${node.topicCount} ${node.topicCount === 1 ? "topic" : "topics"}, written ${new Date(node.writtenAt).toLocaleString()}`;
    oneNotice.textContent = "Loading…";
    oneRenderer?.destroy();
    oneRenderer = null;
    tabs.forEach(({ panel: p }) => p.replaceChildren());
    const loaded = await loadSessionRecord(node, await getStore(), archive);
    if (openNode !== node) return;
    if (!loaded.ok) {
      oneNotice.textContent = loaded.reason;
      pathOption.hidden = true;
      return;
    }
    record = loaded.record;
    pathOption.hidden = !hasPath(record);
    oneNotice.textContent = "";
    showTab(0);
    drawOne();
    backBtn.focus();
  }

  function back() {
    one.collapse();
    openNode = null;
    record = null;
    oneScreen.hidden = true;
    allScreen.hidden = false;
    drawAll();
  }

  backBtn.addEventListener("click", back);
  for (const r of viewRadios) {
    r.addEventListener("change", () => {
      if (!r.checked) return;
      view = r.value === "path" ? "path" : "ontology";
      topicAnchor = null;
      drawOne();
    });
  }

  // ---------------------------------------------------------------- controls and refresh
  segmented(layoutBox, "svLayoutPick", layouts.list(), layoutId, (id) => ((layoutId = resolveId(id, layouts.list(), DEFAULT_LAYOUT)), drawAll()));
  const rendererGroup = rendererBox.closest<HTMLElement>(".kg-control");
  if (rendererGroup) rendererGroup.hidden = true;
  segmented(oneLayoutBox, "svOneLayoutPick", layouts.list(), oneLayoutId, (id) => ((oneLayoutId = resolveId(id, layouts.list(), DEFAULT_LAYOUT)), drawOne()));
  const oneRendererItems = renderers.list();
  const oneRendererGroup = oneRendererBox.closest<HTMLElement>(".kg-control");
  if (oneRendererGroup) oneRendererGroup.hidden = oneRendererItems.length <= 1;
  if (oneRendererItems.length > 1) {
    segmented(oneRendererBox, "svOneRendererPick", oneRendererItems, oneRendererId, (id) => ((oneRendererId = resolveId(id, oneRendererItems, DEFAULT_RENDERER)), drawOne()));
  }

  void loadPastSettings()
    .catch(() => ({ threshold: 0.5 }))
    .then((p) => {
      // The slider starts at the Session search threshold.
      threshold = p.threshold;
      slider.value = String(threshold);
      sliderValue.textContent = threshold.toFixed(2);
    });

  const refreshIfShown = () => {
    if (!panel.hidden && oneScreen.hidden) void loadAll();
  };
  new MutationObserver(refreshIfShown).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("focus", refreshIfShown);
  try {
    new BroadcastChannel(ARCHIVE_CHANNEL).addEventListener("message", refreshIfShown);
    new BroadcastChannel("darshan_sessions").addEventListener("message", refreshIfShown);
  } catch {
    /* focus refresh still works */
  }
  refreshIfShown();
}
