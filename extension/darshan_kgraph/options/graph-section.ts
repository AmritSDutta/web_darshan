// The Graph tab: draws the saved ontology or learning path of the session active on the Sessions tab.
import { registerDefaults, DEFAULT_LAYOUT, DEFAULT_RENDERER } from "../view/defaults.ts";
import { buildModel, defaultFilters, hasPath, sortNodes, topicDetails } from "../view/model.ts";
import { features, layouts, renderers, resolveFeatures, resolveId } from "../view/registry.ts";
import { EDGE_STYLES, STATUS_INFO } from "../view/styles.ts";
import type { Filters, GraphRenderer, Scene, ViewKind } from "../view/types.ts";
import { nextTabIndex } from "./page-tabs.ts";
import { optionsBus } from "./bus.ts";
import { runStatusText } from "./format.ts";
import { createSessionStore, type SessionStore } from "../store/session-store.ts";
import { RELATION_TYPES, TOPIC_STATUSES, type OntologyRecord, type RelationType, type TopicStatus } from "../core/types.ts";

const LAYOUT_KEY = "darshan_kgraph_view_layout";
const RENDERER_KEY = "darshan_kgraph_view_renderer";
const FEATURES_KEY = "darshan_kgraph_view_features";
const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3];
const SVG_NS = "http://www.w3.org/2000/svg";

function must<T extends HTMLElement>(doc: Document, id: string): T {
  const node = doc.getElementById(id);
  if (!node) throw new Error(`Missing #${id} in options.html`);
  return node as T;
}

export function initGraphSection(doc: Document): void {
  registerDefaults();
  const empty = must(doc, "graphEmpty");
  const card = must(doc, "graphCard");
  const titleEl = must(doc, "graphTitle");
  const expandBtn = must<HTMLButtonElement>(doc, "graphExpandBtn");
  const layoutSel = must<HTMLSelectElement>(doc, "graphLayout");
  const rendererSel = must<HTMLSelectElement>(doc, "graphRenderer");
  const featuresBox = must(doc, "graphFeatures");
  const filtersBox = must(doc, "graphFilters");
  const shortcuts = must(doc, "graphShortcuts");
  const noticeText = must(doc, "graphNoticeText");
  const actionBtn = must<HTMLButtonElement>(doc, "graphActionBtn");
  const host = must(doc, "graphHost");
  const legend = must(doc, "graphLegend");
  const zoomOut = must<HTMLButtonElement>(doc, "graphZoomOut");
  const zoomIn = must<HTMLButtonElement>(doc, "graphZoomIn");
  const zoomReset = must<HTMLButtonElement>(doc, "graphZoomReset");
  const viewRadios = [...doc.querySelectorAll<HTMLInputElement>('input[name="graphView"]')];
  const panelTabs = ["details", "topics", "glossary"].map((n) => ({ tab: must<HTMLButtonElement>(doc, `kgtab-${n}`), panel: must(doc, `kgpanel-${n}`) }));

  let storePromise: Promise<SessionStore> | null = null;
  const getStore = () => (storePromise ??= createSessionStore().catch((e) => ((storePromise = null), Promise.reject(e))));

  // --- state ---
  let record: OntologyRecord | null = null;
  let problem = "";
  let view: ViewKind = "ontology";
  const filters: Filters = defaultFilters();
  let layoutId = DEFAULT_LAYOUT;
  let rendererId = DEFAULT_RENDERER;
  let featureFlags = resolveFeatures(undefined);
  let zoomIndex = ZOOM_STEPS.indexOf(1);
  let selectedId: string | null = null;
  let anchorId: string | null = null;
  let cursorId: string | null = null;
  let restoreFocus = false;
  let renderer: GraphRenderer | null = null;
  let renderedWith = "";

  // --- helpers ---
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text; // plain text only
    return n;
  };

  function saveViewOptions() {
    void chrome.storage.local.set({ [LAYOUT_KEY]: layoutId, [RENDERER_KEY]: rendererId, [FEATURES_KEY]: featureFlags });
  }

  // --- controls built from the registries ---
  function buildControls() {
    layoutSel.replaceChildren(...layouts.list().map((l) => new Option(l.label, l.id)));
    rendererSel.replaceChildren(...renderers.list().map((r) => new Option(r.label, r.id)));
    layoutSel.value = layoutId;
    rendererSel.value = rendererId;
    featuresBox.replaceChildren(
      ...features.list().map((f) => {
        const label = el("label", "check");
        const box = el("input");
        box.type = "checkbox";
        box.checked = featureFlags[f.id] === true;
        box.addEventListener("change", () => {
          featureFlags = { ...featureFlags, [f.id]: box.checked };
          saveViewOptions();
          applyFeatureSideEffects();
          draw();
        });
        label.append(box, doc.createTextNode(` ${f.label}`));
        if (f.hint) label.title = f.hint;
        return label;
      }),
    );
  }

  function applyFeatureSideEffects() {
    shortcuts.hidden = featureFlags.showShortcuts !== true;
  }

  function buildFilters() {
    const group = <T extends string>(title: string, items: { value: T; label: string }[], chosen: T[]) => {
      const fs = el("fieldset", "kg-filter");
      fs.append(el("legend", undefined, title));
      for (const item of items) {
        const label = el("label", "check");
        const box = el("input");
        box.type = "checkbox";
        box.checked = chosen.includes(item.value);
        box.addEventListener("change", () => {
          const i = chosen.indexOf(item.value);
          if (box.checked && i < 0) chosen.push(item.value);
          if (!box.checked && i >= 0) chosen.splice(i, 1);
          draw();
        });
        label.append(box, doc.createTextNode(` ${item.label}`));
        fs.append(label);
      }
      return fs;
    };
    filtersBox.replaceChildren(
      group("Origin", [{ value: "session", label: "Session topics" }, { value: "general", label: "General knowledge" }], filters.origins),
      group("Relation type", RELATION_TYPES.map((t) => ({ value: t as RelationType, label: EDGE_STYLES[t].label })), filters.relationTypes),
      group("Status", [...TOPIC_STATUSES.map((s) => ({ value: s as TopicStatus | "none", label: STATUS_INFO[s].label })), { value: "none" as const, label: "No status" }], filters.statuses),
    );
  }

  function buildLegend() {
    legend.replaceChildren();
    const row = (parent: HTMLElement, sample: Node, text: string) => {
      const item = el("span", "kg-legend-item");
      item.append(sample, doc.createTextNode(` ${text}`));
      parent.append(item);
    };
    const statuses = el("div", "kg-legend-group");
    for (const s of TOPIC_STATUSES) {
      const sw = el("span", "kg-swatch");
      sw.style.background = `var(${STATUS_INFO[s].cssVar})`;
      sw.textContent = STATUS_INFO[s].badge;
      row(statuses, sw, STATUS_INFO[s].label);
    }
    const shapes = el("div", "kg-legend-group");
    row(shapes, el("span", "kg-swatch kg-swatch-circle"), "Session topic");
    row(shapes, el("span", "kg-swatch kg-swatch-square"), "General knowledge");
    const lines = el("div", "kg-legend-group");
    for (const t of [...RELATION_TYPES, "LEADS_TO" as const]) {
      const style = EDGE_STYLES[t];
      const svg = doc.createElementNS(SVG_NS, "svg");
      svg.setAttribute("width", "44");
      svg.setAttribute("height", "12");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("class", "kg-legend-line");
      const line = doc.createElementNS(SVG_NS, "line");
      for (const [k, v] of Object.entries({ x1: 2, y1: 6, x2: t === "LEADS_TO" || style.marker === "arrow" ? 36 : 42, y2: 6, "stroke-width": style.width, stroke: "currentColor", ...(style.dash ? { "stroke-dasharray": style.dash } : {}) })) line.setAttribute(k, String(v));
      svg.append(line);
      if (style.marker !== "none") {
        const head = doc.createElementNS(SVG_NS, "path");
        head.setAttribute("d", style.marker === "diamond" ? "M36,6 L40,2 L44,6 L40,10 z" : "M36,1 L44,6 L36,11 z");
        head.setAttribute("fill", style.marker === "triangle" ? "none" : "currentColor");
        head.setAttribute("stroke", "currentColor");
        svg.append(head);
      }
      row(lines, svg, style.label);
    }
    legend.append(statuses, shapes, lines);
  }

  // --- drawing ---
  function ensureRenderer(): GraphRenderer | null {
    const def = renderers.get(rendererId);
    if (!def) return null;
    if (!renderer || renderedWith !== rendererId) {
      renderer?.destroy();
      renderer = def.create(host, {
        onSelect: (id) => {
          selectedId = id;
          showPanelTab(0);
          draw();
        },
        onAnchor: (id) => {
          anchorId = id;
          restoreFocus = true;
          draw();
        },
        onCursor: (id) => {
          cursorId = id;
          restoreFocus = true;
          draw();
        },
      });
      renderedWith = rendererId;
    }
    return renderer;
  }

  function draw() {
    const hasRecord = record !== null;
    card.hidden = !hasRecord && !problem;
    if (!record) return;
    const model = buildModel(record, view, filters);
    const layout = layouts.get(layoutId);
    const r = ensureRenderer();
    if (layout && r) {
      const scene: Scene = {
        model,
        positions: layout.run(model),
        view,
        selectedId,
        anchorId: anchorId && model.nodes.some((n) => n.id === anchorId) ? anchorId : null,
        cursorId,
        features: featureFlags,
        zoom: ZOOM_STEPS[zoomIndex]!,
        restoreFocus,
      };
      restoreFocus = false;
      r.render(scene);
    }
    zoomReset.textContent = `${Math.round(ZOOM_STEPS[zoomIndex]! * 100)}%`;
    zoomOut.disabled = zoomIndex === 0;
    zoomIn.disabled = zoomIndex === ZOOM_STEPS.length - 1;
    renderPanel(model.nodes.map((n) => n.id));
    renderNotice(model.nodes.length);
  }

  function renderNotice(visibleCount: number) {
    actionBtn.hidden = true;
    const run = optionsBus.lastRun();
    const running = run !== null && (run.phase === "ontology" || run.phase === "path");
    if (running && run.sessionId === optionsBus.active()) {
      noticeText.textContent = runStatusText(run);
      return;
    }
    if (!record) return;
    if (view === "path" && !hasPath(record)) {
      noticeText.textContent = "This session has no learning path yet.";
      actionBtn.textContent = "Generate learning path";
      actionBtn.dataset.run = "path";
      actionBtn.hidden = false;
    } else if (visibleCount === 0) {
      noticeText.textContent = "No topics match the current filters.";
    } else {
      noticeText.textContent = run && run.sessionId === optionsBus.active() && run.phase === "failed" ? run.message : "";
    }
  }

  // --- side panel ---
  function showPanelTab(index: number) {
    panelTabs.forEach(({ tab, panel }, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panel.hidden = i !== index;
    });
  }

  function renderPanel(visibleIds: string[]) {
    if (!record) return;
    const [details, topics, glossary] = panelTabs.map((p) => p.panel) as [HTMLElement, HTMLElement, HTMLElement];

    details.replaceChildren();
    const d = selectedId ? topicDetails(record, selectedId) : null;
    if (!d) {
      details.append(el("p", "field-hint", "Select a topic in the graph or in the Topics tab to see its details."));
    } else {
      details.append(el("h3", undefined, d.label));
      const dl = el("dl", "kg-facts");
      for (const [k, v] of [["Origin", d.originText], ["Status", d.statusText], ["Added by the learning path", d.addedByPath ? "Yes" : "No"]] as const) {
        dl.append(el("dt", undefined, k), el("dd", undefined, v));
      }
      details.append(dl, el("p", undefined, d.definition || "No definition."));
      details.append(el("h4", undefined, "Relations"));
      if (d.relations.length === 0) details.append(el("p", "field-hint", "No relations."));
      const ul = el("ul", "kg-relations");
      for (const rel of d.relations) {
        const li = el("li");
        li.append(el("strong", undefined, rel.direction === "out" ? `${rel.typeText} \u2192 ${rel.otherLabel}` : `${rel.otherLabel} \u2192 ${rel.typeText}`));
        if (rel.evidence) li.append(el("div", "kg-evidence", rel.evidence));
        ul.append(li);
      }
      details.append(ul);
    }

    const byId = new Map(record.topics.map((t) => [t.id, t]));
    topics.replaceChildren();
    const list = el("ul", "kg-topic-list");
    for (const id of sortNodes(visibleIds.map((x) => byId.get(x)!).filter(Boolean)).map((t) => t.id)) {
      const t = byId.get(id)!;
      const li = el("li");
      const b = el("button", "kg-topic-btn", t.label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(id === selectedId));
      if (t.status) b.append(el("span", "kg-topic-status", ` ${STATUS_INFO[t.status].label}`));
      b.addEventListener("click", () => {
        selectedId = id;
        cursorId = id;
        showPanelTab(0);
        draw();
      });
      li.append(b);
      list.append(li);
    }
    topics.append(visibleIds.length ? list : el("p", "field-hint", "No topics in this view."));

    glossary.replaceChildren();
    const gl = el("dl", "kg-glossary");
    for (const t of sortNodes(record.topics)) gl.append(el("dt", undefined, t.label), el("dd", undefined, t.definition || "No definition."));
    glossary.append(record.topics.length ? gl : el("p", "field-hint", "No topics yet."));
  }

  // --- loading the active session ---
  async function load() {
    const id = optionsBus.active();
    record = null;
    problem = "";
    if (!id) {
      empty.hidden = false;
      card.hidden = true;
      return;
    }
    empty.hidden = true;
    try {
      const store = await getStore();
      const [saved, sessions] = await Promise.all([store.loadOntology(id), store.listSessions()]);
      if (optionsBus.active() !== id) return; // another session was picked meanwhile
      titleEl.textContent = sessions.find((s) => s.sessionId === id)?.title || "Session";
      card.hidden = false;
      if (saved && saved.ok) {
        record = saved.record;
        draw();
        return;
      }
      renderer?.destroy();
      renderer = null;
      problem = saved ? `The saved ontology is invalid and was not changed: ${saved.reason}` : "";
      panelTabs.forEach(({ panel }) => panel.replaceChildren());
      noticeText.textContent = problem || "This session has no ontology yet.";
      if (!saved) {
        actionBtn.textContent = "Analyze";
        actionBtn.dataset.run = "ontology";
        actionBtn.hidden = false;
      } else actionBtn.hidden = true;
    } catch (error) {
      card.hidden = false;
      noticeText.textContent = `Could not read the saved ontology: ${error instanceof Error ? error.message : "storage error"}`;
      actionBtn.hidden = true;
    }
  }

  function onActiveChanged() {
    // A new session starts in Ontology view with nothing selected.
    view = "ontology";
    for (const r of viewRadios) r.checked = r.value === "ontology";
    selectedId = null;
    anchorId = null;
    cursorId = null;
    zoomIndex = ZOOM_STEPS.indexOf(1);
    void load();
  }

  // --- wiring ---
  for (const r of viewRadios) {
    r.addEventListener("change", () => {
      if (!r.checked) return;
      view = r.value === "path" ? "path" : "ontology";
      anchorId = null;
      draw();
    });
  }
  layoutSel.addEventListener("change", () => {
    layoutId = resolveId(layoutSel.value, layouts.list(), DEFAULT_LAYOUT);
    saveViewOptions();
    draw();
  });
  rendererSel.addEventListener("change", () => {
    rendererId = resolveId(rendererSel.value, renderers.list(), DEFAULT_RENDERER);
    saveViewOptions();
    draw();
  });
  zoomIn.addEventListener("click", () => ((zoomIndex = Math.min(ZOOM_STEPS.length - 1, zoomIndex + 1)), draw()));
  zoomOut.addEventListener("click", () => ((zoomIndex = Math.max(0, zoomIndex - 1)), draw()));
  zoomReset.addEventListener("click", () => ((zoomIndex = ZOOM_STEPS.indexOf(1)), draw()));

  const setExpanded = (on: boolean) => {
    card.classList.toggle("kg-expanded", on);
    expandBtn.textContent = on ? "Exit" : "Expand";
    expandBtn.setAttribute("aria-pressed", String(on));
  };
  expandBtn.addEventListener("click", () => setExpanded(!card.classList.contains("kg-expanded")));
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && card.classList.contains("kg-expanded")) setExpanded(false);
  });

  panelTabs.forEach(({ tab }, i) => {
    tab.addEventListener("click", () => showPanelTab(i));
    tab.addEventListener("keydown", (e) => {
      const next = nextTabIndex(e.key, i, panelTabs.length);
      if (next === null) return;
      e.preventDefault();
      showPanelTab(next);
      panelTabs[next]!.tab.focus();
    });
  });

  actionBtn.addEventListener("click", () => {
    const from = actionBtn.dataset.run === "path" ? "path" : "ontology";
    actionBtn.hidden = true;
    noticeText.textContent = "Starting…";
    void optionsBus.run(from);
  });

  optionsBus.onActive(() => onActiveChanged());
  optionsBus.onResults((id) => {
    if (id === optionsBus.active()) void load();
  });
  optionsBus.onRun(() => {
    if (record) renderNotice(buildModel(record, view, filters).nodes.length);
    else if (card.hidden === false && optionsBus.lastRun()?.sessionId === optionsBus.active()) noticeText.textContent = runStatusText(optionsBus.lastRun()!);
  });

  // Saved view options, with a fallback for ids that are no longer registered.
  void chrome.storage.local.get([LAYOUT_KEY, RENDERER_KEY, FEATURES_KEY]).then((saved) => {
    layoutId = resolveId(saved[LAYOUT_KEY], layouts.list(), DEFAULT_LAYOUT);
    rendererId = resolveId(saved[RENDERER_KEY], renderers.list(), DEFAULT_RENDERER);
    featureFlags = resolveFeatures(saved[FEATURES_KEY]);
    buildControls();
    applyFeatureSideEffects();
    if (record) draw();
  });
  buildControls();
  buildFilters();
  buildLegend();
  showPanelTab(0);
}
