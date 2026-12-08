// The Graph tab: draws the saved ontology or learning path of the session active on the Sessions tab.
import { registerDefaults, DEFAULT_LAYOUT, DEFAULT_RENDERER } from "../view/defaults.ts";
import { buildModel, defaultFilters, hasPath, sortNodes, topicDetails } from "../view/model.ts";
import { features, layouts, renderers, resolveFeatures, resolveId } from "../view/registry.ts";
import { EDGE_STYLES, STATUS_INFO } from "../view/styles.ts";
import type { Filters, GraphRenderer, Scene, ViewKind } from "../view/types.ts";
import { nextTabIndex } from "./page-tabs.ts";
import { optionsBus } from "./bus.ts";
import { runStatusText, usageLine } from "./format.ts";
import { createSessionStore, type SessionStore } from "../store/session-store.ts";
import { RELATION_TYPES, TOPIC_STATUSES, type OntologyRecord, type ReadingLink, type RelationType, type StudyQuestion, type StudySet, type TopicStatus } from "../core/types.ts";
import { MAX_QUESTION_TOPICS } from "../core/limits.ts";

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
  const frame = must(doc, "graphFrame");
  const usageEl = must(doc, "graphUsage");
  const layoutBox = must(doc, "graphLayout");
  const rendererBox = must(doc, "graphRenderer");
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
  const annotateBtn = must<HTMLButtonElement>(doc, "annotateBtn");
  const questionsBtn = must<HTMLButtonElement>(doc, "questionsBtn");
  const readingLinks = must<HTMLInputElement>(doc, "readingLinks");
  const panelTabs = ["details", "topics", "glossary", "questions"].map((n) => ({ tab: must<HTMLButtonElement>(doc, `kgtab-${n}`), panel: must(doc, `kgpanel-${n}`) }));

  let storePromise: Promise<SessionStore> | null = null;
  const getStore = () => (storePromise ??= createSessionStore().catch((e) => ((storePromise = null), Promise.reject(e))));

  // --- state ---
  let record: OntologyRecord | null = null;
  let study: StudySet | null = null;
  /** Topics picked in the Topics tab for Annotate and Suggest questions. */
  const picked = new Set<string>();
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
  /** A segmented radio group built from a registry list. */
  function segmented(box: HTMLElement, name: string, items: { id: string; label: string }[], chosen: string, onPick: (id: string) => void) {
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
  }

  function buildControls() {
    segmented(layoutBox, "graphLayout", layouts.list(), layoutId, (id) => {
      layoutId = resolveId(id, layouts.list(), DEFAULT_LAYOUT);
      saveViewOptions();
      draw();
    });
    segmented(rendererBox, "graphRenderer", renderers.list(), rendererId, (id) => {
      rendererId = resolveId(id, renderers.list(), DEFAULT_RENDERER);
      saveViewOptions();
      draw();
    });
    featuresBox.replaceChildren(
      ...features.list().map((f) => {
        const label = el("label", "kg-chip");
        const box = el("input");
        box.type = "checkbox";
        box.checked = featureFlags[f.id] === true;
        box.addEventListener("change", () => {
          featureFlags = { ...featureFlags, [f.id]: box.checked };
          saveViewOptions();
          applyFeatureSideEffects();
          draw();
        });
        label.append(box, el("span", undefined, f.label));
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
      const fs = el("div", "kg-filter");
      fs.setAttribute("role", "group");
      const caption = el("span", "kg-caption", title);
      caption.id = `kgcap-filter-${title.toLowerCase().replace(/\W+/g, "-")}`;
      fs.setAttribute("aria-labelledby", caption.id);
      const chips = el("div", "kg-chips");
      fs.append(caption, chips);
      for (const item of items) {
        const label = el("label", "kg-chip");
        const box = el("input");
        box.type = "checkbox";
        box.checked = chosen.includes(item.value);
        box.addEventListener("change", () => {
          const i = chosen.indexOf(item.value);
          if (box.checked && i < 0) chosen.push(item.value);
          if (!box.checked && i >= 0) chosen.splice(i, 1);
          draw();
        });
        label.append(box, el("span", undefined, item.label));
        chips.append(label);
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
      const sw = el("span", `kg-swatch kg-swatch-circle kg-swatch-${s}`);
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
      svg.setAttribute("class", `kg-legend-line${t === "LEADS_TO" ? " kg-legend-path" : ""}`);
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
    const titled = (title: string, body: HTMLElement) => {
      const wrap = el("div", "kg-legend-block");
      wrap.append(el("span", "kg-caption", title), body);
      return wrap;
    };
    legend.append(titled("Status", statuses), titled("Topic", shapes), titled("Relation", lines));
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
    renderStudyControls();
  }

  function renderNotice(visibleCount: number) {
    actionBtn.hidden = true;
    const run = optionsBus.lastRun();
    const running = run !== null && ["ontology", "path", "annotate", "questions"].includes(run.phase);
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
      // The outcome of the last run for this session (failure, cancel, or what Annotate and Suggest questions did), with its notes.
      const mine = run && run.sessionId === optionsBus.active() && ["done", "failed", "cancelled"].includes(run.phase);
      noticeText.textContent = mine ? [run.message, ...run.notes].filter(Boolean).join(" ") : "";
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
    const [details, topics, glossary, questionsPanel] = panelTabs.map((p) => p.panel) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];

    details.replaceChildren();
    const d = selectedId ? topicDetails(record, selectedId) : null;
    if (!d) {
      details.append(el("p", "field-hint", "Select a topic in the graph or in the Topics tab to see its details."));
    } else {
      details.append(el("h3", "kg-detail-title", d.label));
      const tags = el("div", "kg-tags");
      tags.append(el("span", "kg-tag", d.originText));
      const status = record.topics.find((t) => t.id === d.id)?.status;
      tags.append(el("span", `kg-tag${status ? ` kg-tag-${status}` : ""}`, d.statusText));
      if (d.addedByPath) tags.append(el("span", "kg-tag", "Added by the learning path"));
      details.append(tags, el("p", "kg-definition", d.definition || "No definition."));
      const topicDetailsList = record.topics.find((t) => t.id === d.id)?.details ?? [];
      if (topicDetailsList.length) {
        details.append(el("h4", "kg-subhead", "General knowledge"));
        const dl = el("ul", "kg-details");
        for (const line of topicDetailsList) dl.append(el("li", undefined, line));
        details.append(dl);
      }
      details.append(el("h4", "kg-subhead", `Relations (${d.relations.length})`));
      if (d.relations.length === 0) details.append(el("p", "field-hint", "No relations."));
      const ul = el("ul", "kg-relations");
      for (const rel of d.relations) {
        const li = el("li", "kg-relation");
        const line = el("div", "kg-relation-line");
        const verb = el("span", "kg-verb", EDGE_STYLES[rel.typeText as RelationType]?.label ?? rel.typeText);
        // Read as a sentence: "<from> uses <to>".
        if (rel.direction === "out") line.append(el("span", "kg-self", d.label), verb, el("strong", undefined, rel.otherLabel));
        else line.append(el("strong", undefined, rel.otherLabel), verb, el("span", "kg-self", d.label));
        li.append(line);
        if (rel.evidence) li.append(el("div", "kg-evidence", rel.evidence));
        ul.append(li);
      }
      details.append(ul);
      const own = (study?.questions ?? []).filter((q) => q.topicId === d.id);
      const ownLinks = (study?.links ?? []).filter((l) => l.topicId === d.id);
      if (own.length || ownLinks.length) {
        details.append(el("h4", "kg-subhead", `Study questions (${own.length})`));
        details.append(questionList(own, ownLinks));
      }
    }

    const byId = new Map(record.topics.map((t) => [t.id, t]));
    topics.replaceChildren();
    const list = el("ul", "kg-topic-list");
    for (const id of sortNodes(visibleIds.map((x) => byId.get(x)!).filter(Boolean)).map((t) => t.id)) {
      const t = byId.get(id)!;
      const li = el("li", "kg-topic-row");
      const pick = el("input");
      pick.type = "checkbox";
      pick.className = "kg-pick";
      pick.checked = picked.has(id);
      pick.setAttribute("aria-label", `Pick ${t.label} for Annotate and Suggest questions`);
      pick.addEventListener("change", () => {
        if (pick.checked) picked.add(id);
        else picked.delete(id);
        renderStudyControls();
      });
      li.append(pick);
      const b = el("button", "kg-topic-btn", t.label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(id === selectedId));
      b.prepend(el("span", `kg-dot kg-dot-${t.status ?? "none"}${t.origin === "general" ? " kg-dot-square" : ""}`));
      if (t.status) b.append(el("span", "kg-topic-status", STATUS_INFO[t.status].label));
      b.addEventListener("click", () => {
        selectedId = id;
        cursorId = id;
        showPanelTab(0);
        draw();
      });
      li.append(b);
      list.append(li);
    }
    topics.append(el("p", "field-hint", "Tick topics to pick them for Annotate and Suggest questions."));
    topics.append(visibleIds.length ? list : el("p", "field-hint", "No topics in this view."));

    glossary.replaceChildren();
    const gl = el("dl", "kg-glossary");
    for (const t of sortNodes(record.topics)) gl.append(el("dt", undefined, t.label), el("dd", undefined, t.definition || "No definition."));
    glossary.append(record.topics.length ? gl : el("p", "field-hint", "No topics yet."));

    questionsPanel.replaceChildren();
    const all = study?.questions ?? [];
    if (all.length === 0) {
      questionsPanel.append(el("p", "field-hint", "No study questions yet. Pick topics in the Topics tab (or select one in the graph) and press Suggest questions."));
    } else {
      for (const t of sortNodes(record.topics)) {
        const qs = all.filter((q) => q.topicId === t.id);
        if (qs.length === 0) continue;
        questionsPanel.append(el("h4", "kg-subhead", t.label));
        questionsPanel.append(questionList(qs, (study?.links ?? []).filter((l) => l.topicId === t.id)));
      }
    }
  }

  /** Questions with a folded answer hint, then reading links. Text from the model is plain text; links are https only. */
  function questionList(qs: StudyQuestion[], links: ReadingLink[]): HTMLElement {
    const wrap = el("div", "kg-questions");
    const ol = el("ol", "kg-question-list");
    for (const q of qs) {
      const li = el("li", undefined, q.question);
      if (q.answerHint) {
        const hint = el("details", "kg-hint");
        hint.append(el("summary", undefined, "Hint"), el("p", undefined, q.answerHint));
        li.append(hint);
      }
      ol.append(li);
    }
    if (qs.length) wrap.append(ol);
    if (links.length) {
      const ul = el("ul", "kg-links");
      for (const l of links) {
        if (!/^https:\/\//.test(l.url)) continue;
        const a = el("a", undefined, l.title);
        a.href = l.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        const li = el("li");
        li.append(a);
        ul.append(li);
      }
      wrap.append(el("span", "kg-caption", "Reading"), ul);
    }
    return wrap;
  }

  function studyTargets(kind: "annotate" | "questions"): string[] | string {
    const pickedNow = [...picked].filter((id) => record?.topics.some((t) => t.id === id));
    if (kind === "annotate") return pickedNow;
    const ids = pickedNow.length ? pickedNow : selectedId ? [selectedId] : [];
    if (ids.length === 0) return "Pick topics in the Topics tab, or select one in the graph, then press Suggest questions.";
    if (ids.length > MAX_QUESTION_TOPICS) return `Pick at most ${MAX_QUESTION_TOPICS} topics for study questions.`;
    return ids;
  }

  function renderStudyControls() {
    const run = optionsBus.lastRun();
    const busy = run !== null && ["ontology", "path", "annotate", "questions"].includes(run.phase);
    annotateBtn.disabled = busy || !record;
    questionsBtn.disabled = busy || !record;
    annotateBtn.textContent = picked.size ? `Annotate (${picked.size})` : "Annotate all";
    questionsBtn.textContent = picked.size ? `Suggest questions (${picked.size})` : "Suggest questions";
  }

  async function startStudy(kind: "annotate" | "questions") {
    const targets = studyTargets(kind);
    if (typeof targets === "string") {
      noticeText.textContent = targets;
      return;
    }
    noticeText.textContent = "Starting…";
    await optionsBus.runStudy(kind, { topicIds: targets, withLinks: kind === "questions" && readingLinks.checked });
  }

  // --- loading the active session ---
  async function load() {
    const id = optionsBus.active();
    record = null;
    study = null;
    problem = "";
    usageEl.textContent = "";
    if (!id) {
      empty.hidden = false;
      card.hidden = true;
      return;
    }
    empty.hidden = true;
    try {
      const store = await getStore();
      const [saved, sessions, usage, savedStudy] = await Promise.all([store.loadOntology(id), store.listSessions(), store.loadUsage(id), store.loadStudy(id)]);
      if (optionsBus.active() !== id) return; // another session was picked meanwhile
      usageEl.textContent = usageLine(usage);
      study = savedStudy;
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
      renderStudyControls();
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
    picked.clear();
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
  zoomIn.addEventListener("click", () => ((zoomIndex = Math.min(ZOOM_STEPS.length - 1, zoomIndex + 1)), draw()));
  zoomOut.addEventListener("click", () => ((zoomIndex = Math.max(0, zoomIndex - 1)), draw()));
  zoomReset.addEventListener("click", () => ((zoomIndex = ZOOM_STEPS.indexOf(1)), draw()));

  // Expand enlarges only the graph box; its zoom and Exit controls stay inside it.
  const setExpanded = (on: boolean) => {
    frame.classList.toggle("kg-expanded", on);
    expandBtn.textContent = on ? "Exit" : "Expand";
    expandBtn.setAttribute("aria-pressed", String(on));
  };
  expandBtn.addEventListener("click", () => setExpanded(!frame.classList.contains("kg-expanded")));
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && frame.classList.contains("kg-expanded")) setExpanded(false);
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

  annotateBtn.addEventListener("click", () => void startStudy("annotate"));
  questionsBtn.addEventListener("click", () => void startStudy("questions"));
  optionsBus.onRun(() => renderStudyControls());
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
