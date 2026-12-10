// SVG renderer. Every piece of text from a conversation or a model goes in through textContent.
import { neighborIds, stepText } from "../model.ts";
import { keyIntent } from "../nav.ts";
import { cutAt } from "../../core/text.ts";
import { EDGE_STYLES, NODE_RADIUS, STATUS_INFO, topicRadius } from "../styles.ts";
import type { GEdge, GNode, GraphModel, GraphRenderer, Point, RenderHandlers, Scene } from "../types.ts";

const NS = "http://www.w3.org/2000/svg";
const PAD = 80;
const MIN_W = 640;
const MIN_H = 420;
const LABEL_MAX = 24;

export function shortLabel(label: string, max = LABEL_MAX): string {
  return label.length > max ? `${cutAt(label, max - 1)}…` : label;
}

/** Path from one topic to another, ending at the edge of each circle. `offset` bends parallel edges apart. */
export function edgePath(a: Point, b: Point, offset = 0, radius = NODE_RADIUS + 3, radiusTo = radius): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const sx = a.x + ux * radius;
  const sy = a.y + uy * radius;
  const ex = b.x - ux * (radiusTo + 4);
  const ey = b.y - uy * (radiusTo + 4);
  const f = (n: number) => Math.round(n * 10) / 10;
  if (offset === 0) return `M${f(sx)},${f(sy)} L${f(ex)},${f(ey)}`;
  const cx = (a.x + b.x) / 2 - uy * offset * 2;
  const cy = (a.y + b.y) / 2 + ux * offset * 2;
  return `M${f(sx)},${f(sy)} Q${f(cx)},${f(cy)} ${f(ex)},${f(ey)}`;
}

/** The middle of an edge drawn by edgePath (the curve's point at t = 0.5 when it is bent). */
export function edgeMidpoint(a: Point, b: Point, offset = 0): Point {
  const f = (n: number) => Math.round(n * 10) / 10;
  if (offset === 0) return { x: f((a.x + b.x) / 2), y: f((a.y + b.y) / 2) };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const cx = (a.x + b.x) / 2 - (dy / len) * offset * 2;
  const cy = (a.y + b.y) / 2 + (dx / len) * offset * 2;
  // Quadratic Bezier at t = 0.5: a quarter of each end plus half of the control point.
  return { x: f(0.25 * a.x + 0.5 * cx + 0.25 * b.x), y: f(0.25 * a.y + 0.5 * cy + 0.25 * b.y) };
}

/** Offsets that keep edges between the same two topics apart. */
export function parallelOffsets(edges: GEdge[]): Map<string, number> {
  const groups = new Map<string, GEdge[]>();
  for (const e of edges) {
    const key = e.from < e.to ? `${e.from}\u0000${e.to}` : `${e.to}\u0000${e.from}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(e);
  }
  const out = new Map<string, number>();
  for (const group of groups.values()) {
    group.forEach((e, i) => {
      const base = (i - (group.length - 1) / 2) * 20;
      out.set(e.id, e.from < e.to ? base : -base);
    });
  }
  return out;
}

export function nodeAriaLabel(node: GNode, relationCount: number, stepCount = 0): string {
  const parts = [node.label, node.origin === "session" ? "session topic" : "general knowledge topic"];
  if (node.status) parts.push(STATUS_INFO[node.status].label);
  if (node.step && stepCount) parts.push(stepText(node.step, stepCount));
  parts.push(`${relationCount} ${relationCount === 1 ? "relation" : "relations"}`);
  return parts.join(", ");
}

export function bounds(positions: Map<string, Point>): { minX: number; minY: number; width: number; height: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of positions.values()) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) return { minX: -MIN_W / 2, minY: -MIN_H / 2, width: MIN_W, height: MIN_H };
  const width = Math.max(MIN_W, maxX - minX + PAD * 2);
  const height = Math.max(MIN_H, maxY - minY + PAD * 2);
  return { minX: (minX + maxX) / 2 - width / 2, minY: (minY + maxY) / 2 - height / 2, width, height };
}

export function createSvgRenderer(host: HTMLElement, handlers: RenderHandlers): GraphRenderer {
  const doc = host.ownerDocument;
  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
    const node = doc.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };

  const svg = el("svg", { class: "kg-svg", role: "group", "aria-label": "Topic graph" });
  host.replaceChildren(svg);
  let current: Scene | null = null;

  const idOf = (target: EventTarget | null): string | null => {
    let node = target as Element | null;
    while (node && node !== (svg as Element)) {
      const id = node.getAttribute?.("data-id");
      if (id) return id;
      node = node.parentNode as Element | null;
    }
    return null;
  };

  svg.addEventListener("click", (event) => {
    if (!current?.features.interactive) return;
    const id = idOf(event.target);
    if (id) {
      handlers.onCursor(id);
      handlers.onSelect(id);
    }
  });

  svg.addEventListener("keydown", (event) => {
    if (!current?.features.interactive) return;
    const key = (event as KeyboardEvent).key;
    const intent = keyIntent(key, { model: current.model, cursorId: idOf(event.target) ?? current.cursorId, anchorId: current.anchorId });
    if (!intent) return;
    event.preventDefault();
    if (intent.type === "cursor") handlers.onCursor(intent.id);
    else if (intent.type === "anchor") handlers.onAnchor(intent.id);
    else handlers.onSelect(intent.id);
  });

  function markerDefs(): SVGElement {
    const defs = el("defs");
    // Marker colours come from CSS classes, because a marker does not inherit the colour of the line using it.
    for (const tone of ["base", "accent"] as const) {
      for (const kind of ["arrow", "triangle", "diamond"] as const) {
        const m = el("marker", { id: `kg-m-${kind}-${tone}`, class: `kg-marker kg-marker-${tone}`, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 9, markerHeight: 9, orient: "auto-start-reverse", markerUnits: "userSpaceOnUse" });
        if (kind === "arrow") m.append(el("path", { d: "M0,0 L10,5 L0,10 z", class: "kg-marker-fill" }));
        if (kind === "triangle") m.append(el("path", { d: "M1,1 L9,5 L1,9 z", class: "kg-marker-hollow" }));
        if (kind === "diamond") m.append(el("path", { d: "M0,5 L5,1 L10,5 L5,9 z", class: "kg-marker-fill" }));
        defs.append(m);
      }
    }
    return defs;
  }

  // Radius of every drawn topic, set at the start of each render for the edge ends.
  let radii = new Map<string, number>();

  function drawEdge(scene: Scene, e: GEdge, offsets: Map<string, number>, dim: boolean, lit: boolean): SVGElement | null {
    const a = scene.positions.get(e.from);
    const b = scene.positions.get(e.to);
    if (!a || !b) return null;
    const style = EDGE_STYLES[e.type];
    const tone = lit || e.type === "LEADS_TO" ? "accent" : "base";
    const offset = offsets.get(e.id) ?? 0;
    const d = edgePath(a, b, offset, (radii.get(e.from) ?? NODE_RADIUS) + 3, (radii.get(e.to) ?? NODE_RADIUS) + 3);
    const g = el("g", { class: `kg-edge-g${lit ? " kg-edge-g-lit" : ""}`, "data-edge": e.id, ...(dim ? { opacity: 0.15 } : {}) });
    const path = el("path", {
      d,
      class: `kg-edge kg-edge-${e.type.toLowerCase()} kg-edge-${e.origin}${lit ? " kg-edge-lit" : ""}`,
      fill: "none",
      "stroke-width": style.width,
      ...(style.dash ? { "stroke-dasharray": style.dash, "stroke-linecap": style.dash.startsWith("1 ") ? "round" : "butt" } : {}),
      ...(style.marker !== "none" ? { "marker-end": `url(#kg-m-${style.marker}-${tone})` } : {}),
    });
    // A wide transparent copy of the line makes the hover easy to reach.
    const hit = el("path", { d, class: "kg-edge-hit", fill: "none", "stroke-width": 14 });
    const mid = edgeMidpoint(a, b, offset);
    const label = el("text", { class: "kg-edge-label", x: mid.x, y: mid.y, "text-anchor": "middle", "dominant-baseline": "central", "aria-hidden": "true" });
    label.textContent = style.label; // plain text
    const title = el("title");
    const byId = new Map(scene.model.nodes.map((n) => [n.id, n.label]));
    title.textContent = `${byId.get(e.from) ?? e.from} ${style.label} ${byId.get(e.to) ?? e.to}${e.evidence ? `: ${e.evidence}` : ""}`;
    g.append(path, hit, label, title);
    return g;
  }

  function drawNode(scene: Scene, node: GNode, tabbable: string | null, model: GraphModel, dim: boolean): SVGElement {
    const p = scene.positions.get(node.id) ?? { x: 0, y: 0 };
    const interactive = scene.features.interactive;
    const tone = scene.features.statusColours && node.status ? `kg-tone-${node.status}` : "kg-tone-plain";
    const selected = scene.selectedId === node.id;
    const main = model.mainTopic === node.id;
    const g = el("g", {
      class: `kg-node ${tone}${selected ? " kg-selected" : ""}${scene.anchorId === node.id ? " kg-anchor" : ""}${main ? " kg-main-topic" : ""}`,
      "data-id": node.id,
      transform: `translate(${p.x},${p.y})`,
      ...(interactive ? { role: "button", tabindex: tabbable === node.id ? 0 : -1, "aria-pressed": String(selected) } : { role: "img" }),
      "aria-label": nodeAriaLabel(node, neighborIds(model, node.id).length, model.stepCount ?? 0),
      ...(dim ? { opacity: 0.28 } : {}),
    });
    const r = topicRadius(node.importance);
    const halo = r + 7;
    // Shape tells the origin: circle for a session topic, rounded square for general knowledge.
    const shape = (radius: number, cls: string) =>
      node.origin === "session"
        ? el("circle", { r: radius, class: cls })
        : el("rect", { x: -radius, y: -radius, width: radius * 2, height: radius * 2, rx: Math.round(radius / 3), class: cls });
    g.append(shape(halo, "kg-halo"));
    if (selected) g.append(shape(halo, "kg-ring"));
    g.append(shape(r, "kg-shape"));
    if (node.status) {
      const badge = el("text", { class: "kg-badge", "text-anchor": "middle", "dominant-baseline": "central", "aria-hidden": "true" });
      badge.textContent = STATUS_INFO[node.status].badge;
      g.append(badge);
    }
    if (scene.view === "path" && node.step) {
      // The 1..N position on the path, in a small tag at the top right of the topic.
      const tag = el("g", { class: `kg-step${node.step === 1 ? " kg-step-start" : node.step === model.stepCount ? " kg-step-end" : ""}`, transform: `translate(${r * 0.8},${-r * 0.8})`, "aria-hidden": "true" });
      tag.append(el("circle", { r: 9, class: "kg-step-bg" }));
      const num = el("text", { class: "kg-step-num", "text-anchor": "middle", "dominant-baseline": "central" });
      num.textContent = String(node.step);
      tag.append(num);
      g.append(tag);
    }
    const label = el("text", { class: "kg-label", "text-anchor": "middle", y: r + 18, "aria-hidden": "true" });
    label.textContent = shortLabel(node.label);
    const title = el("title");
    title.textContent = node.label;
    g.append(label, title);
    return g;
  }

  return {
    render(scene) {
      current = scene;
      const { model } = scene;
      const box = bounds(scene.positions);
      svg.setAttribute("viewBox", `${box.minX} ${box.minY} ${box.width} ${box.height}`);
      // At 100% the whole graph fits its box; zooming in makes the drawing larger and the box scrolls.
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      // Set through the style object: the extension's CSP (style-src 'self') refuses inline style attributes.
      (svg as unknown as ElementCSSInlineStyle).style.width = `${Math.round(scene.zoom * 100)}%`;
      (svg as unknown as ElementCSSInlineStyle).style.height = `${Math.round(scene.zoom * 100)}%`;
      svg.setAttribute("aria-label", scene.view === "path" ? "Learning path graph" : "Ontology graph");

      const related = scene.anchorId ? new Set([scene.anchorId, ...neighborIds(model, scene.anchorId)]) : null;
      radii = new Map(model.nodes.map((n) => [n.id, topicRadius(n.importance)]));
      const offsets = parallelOffsets(model.edges);
      const edges = el("g", { class: "kg-edges" });
      for (const e of model.edges) {
        const touchesAnchor = related !== null && (e.from === scene.anchorId || e.to === scene.anchorId);
        const touchesSelected = scene.selectedId !== null && (e.from === scene.selectedId || e.to === scene.selectedId);
        const node = drawEdge(scene, e, offsets, related !== null && !touchesAnchor, touchesAnchor || (related === null && touchesSelected));
        if (node) edges.append(node);
      }
      const tabbable = scene.features.interactive ? (scene.cursorId && model.nodes.some((n) => n.id === scene.cursorId) ? scene.cursorId : (scene.selectedId && model.nodes.some((n) => n.id === scene.selectedId) ? scene.selectedId : (model.nodes[0]?.id ?? null))) : null;
      const nodes = el("g", { class: "kg-nodes" });
      for (const n of model.nodes) nodes.append(drawNode(scene, n, tabbable, model, related !== null && !related.has(n.id)));
      svg.replaceChildren(markerDefs(), edges, nodes);

      if (scene.restoreFocus && scene.cursorId) {
        const target = [...svg.querySelectorAll("[data-id]")].find((n) => n.getAttribute("data-id") === scene.cursorId) as unknown as HTMLElement | undefined;
        target?.focus?.();
      }
    },
    destroy() {
      host.replaceChildren();
      current = null;
    },
  };
}
