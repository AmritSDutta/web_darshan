// SVG drawing of the all-sessions graph. Size follows the topic count; live sessions are solid, archived ones
// dashed (a difference that does not rely on colour); the active session has a second ring. Links carry
// their score. All text goes in through textContent.
import { keyIntent } from "../view/nav.ts";
import { bounds, edgeMidpoint, edgePath, shortLabel } from "../view/renderers/svg.ts";
import type { GraphModel, Positions } from "../view/types.ts";
import { clusterSizes, clusterTone, nodeRadius, type SessionLink, type SessionNode } from "./model.ts";
import { clusterLetter } from "../core/cluster.ts";

const NS = "http://www.w3.org/2000/svg";

export interface SessionScene {
  nodes: SessionNode[];
  links: SessionLink[];
  model: GraphModel;
  positions: Positions;
  selectedId: string | null;
  anchorId: string | null;
  cursorId: string | null;
  zoom: number;
  restoreFocus: boolean;
  /** Sessions per cluster over every loaded session, not only the ones drawn (at most 200 are drawn). */
  clusterSizes?: ReadonlyMap<number, number>;
}

export interface SessionHandlers {
  onSelect(id: string): void;
  onOpen(id: string): void;
  onAnchor(id: string | null): void;
  onCursor(id: string): void;
}

export function sessionAriaLabel(n: SessionNode, linkCount: number, grouped = false): string {
  return [n.title || "(no title)", n.source === "live" ? "live session" : "archived session", `${n.topicCount} ${n.topicCount === 1 ? "topic" : "topics"}`, `${linkCount} ${linkCount === 1 ? "link" : "links"}`, ...(grouped && n.cCluster !== undefined ? [`cluster ${clusterLetter(n.cCluster)}`] : []), ...(n.active ? ["active"] : [])].join(", ");
}

export function createSessionRenderer(host: HTMLElement, handlers: SessionHandlers) {
  const doc = host.ownerDocument;
  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
    const node = doc.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  const svg = el("svg", { class: "kg-svg sv-svg", role: "group", "aria-label": "Sessions graph" });
  host.replaceChildren(svg);
  let current: SessionScene | null = null;

  const idOf = (target: EventTarget | null): string | null => {
    let node = target as Element | null;
    while (node && node !== (svg as Element)) {
      const id = node.getAttribute?.("data-id");
      if (id) return id;
      node = node.parentNode as Element | null;
    }
    return null;
  };

  svg.addEventListener("click", (e) => {
    const id = idOf(e.target);
    if (id) {
      handlers.onCursor(id);
      handlers.onSelect(id);
    }
  });
  svg.addEventListener("dblclick", (e) => {
    const id = idOf(e.target);
    if (id) handlers.onOpen(id);
  });
  svg.addEventListener("keydown", (event) => {
    if (!current) return;
    const intent = keyIntent((event as KeyboardEvent).key, { model: current.model, cursorId: idOf(event.target) ?? current.cursorId, anchorId: current.anchorId });
    if (!intent) return;
    event.preventDefault();
    if (intent.type === "cursor") handlers.onCursor(intent.id);
    else if (intent.type === "anchor") handlers.onAnchor(intent.id);
    else handlers.onSelect(intent.id);
  });

  return {
    render(scene: SessionScene) {
      current = scene;
      const box = bounds(scene.positions);
      svg.setAttribute("viewBox", `${box.minX - 20} ${box.minY - 20} ${box.width + 40} ${box.height + 40}`);
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      (svg as unknown as ElementCSSInlineStyle).style.width = `${Math.round(scene.zoom * 100)}%`;
      (svg as unknown as ElementCSSInlineStyle).style.height = `${Math.round(scene.zoom * 100)}%`;
      const byId = new Map(scene.nodes.map((n) => [n.key, n]));
      const related = scene.anchorId ? new Set([scene.anchorId, ...scene.links.filter((l) => l.from === scene.anchorId || l.to === scene.anchorId).flatMap((l) => [l.from, l.to])]) : null;

      const edges = el("g", { class: "sv-edges" });
      for (const l of scene.links) {
        const a = scene.positions.get(l.from);
        const b = scene.positions.get(l.to);
        if (!a || !b) continue;
        const touches = (id: string | null) => id !== null && (l.from === id || l.to === id);
        const lit = touches(scene.selectedId) || touches(scene.anchorId);
        const g = el("g", { class: `kg-edge-g sv-link${lit ? " kg-edge-g-lit" : ""}`, ...(related && !touches(scene.anchorId) ? { opacity: 0.15 } : {}) });
        const d = edgePath(a, b, 0, nodeRadius(byId.get(l.from)?.topicCount ?? 0) + 3);
        g.append(el("path", { d, class: `kg-edge sv-edge${lit ? " kg-edge-lit" : ""}`, fill: "none", "stroke-width": 1 + 3 * l.score }));
        g.append(el("path", { d, class: "kg-edge-hit", fill: "none", "stroke-width": 14 }));
        const mid = edgeMidpoint(a, b);
        const label = el("text", { class: "kg-edge-label sv-score", x: mid.x, y: mid.y, "text-anchor": "middle", "dominant-baseline": "central", "aria-hidden": "true" });
        label.textContent = l.score.toFixed(2);
        const title = el("title");
        title.textContent = `${byId.get(l.from)?.title || "(no title)"} and ${byId.get(l.to)?.title || "(no title)"}: ${l.score.toFixed(2)}, shared words: ${l.shared.join(", ")}`;
        g.append(label, title);
        edges.append(g);
      }

      const sizes = scene.clusterSizes ?? clusterSizes(scene.nodes);
      const tabbable = scene.cursorId && byId.has(scene.cursorId) ? scene.cursorId : scene.selectedId && byId.has(scene.selectedId) ? scene.selectedId : scene.nodes[0]?.key ?? null;
      const nodes = el("g", { class: "sv-nodes" });
      for (const n of scene.nodes) {
        const p = scene.positions.get(n.key) ?? { x: 0, y: 0 };
        const r = nodeRadius(n.topicCount);
        const links = scene.links.filter((l) => l.from === n.key || l.to === n.key).length;
        const selected = scene.selectedId === n.key;
        // A cluster of one session is not a group: no colour and no letter.
        const grouped = n.cCluster !== undefined && (sizes.get(n.cCluster) ?? 0) > 1;
        const g = el("g", {
          class: `kg-node sv-node sv-${n.source}${grouped ? ` sv-cluster-${clusterTone(n.cCluster!)}` : ""}${selected ? " kg-selected" : ""}${n.active ? " sv-active" : ""}${scene.anchorId === n.key ? " kg-anchor" : ""}`,
          "data-id": n.key,
          transform: `translate(${p.x},${p.y})`,
          role: "button",
          tabindex: tabbable === n.key ? 0 : -1,
          "aria-pressed": String(selected),
          "aria-label": sessionAriaLabel(n, links, grouped),
          ...(related && !related.has(n.key) ? { opacity: 0.28 } : {}),
        });
        g.append(el("circle", { r: r + 7, class: "kg-halo" }));
        if (n.active) g.append(el("circle", { r: r + 5, class: "sv-active-ring", fill: "none" }));
        g.append(el("circle", { r, class: "kg-shape sv-shape" }));
        const count = el("text", { class: "kg-badge sv-count", "text-anchor": "middle", "dominant-baseline": "central", "aria-hidden": "true" });
        count.textContent = String(n.topicCount);
        const label = el("text", { class: "kg-label", "text-anchor": "middle", y: r + 18, "aria-hidden": "true" });
        label.textContent = shortLabel(n.title || "(no title)", 28);
        const title = el("title");
        title.textContent = `${n.title || "(no title)"} (${n.source})`;
        g.append(count, label, title);
        if (grouped) {
          const tag = el("text", { class: "sv-cluster-tag", x: -r * 0.75, y: -r * 0.75, "text-anchor": "middle", "dominant-baseline": "central", "aria-hidden": "true" });
          tag.textContent = clusterLetter(n.cCluster!);
          g.append(tag);
        }
        nodes.append(g);
      }
      svg.replaceChildren(edges, nodes);
      if (scene.restoreFocus && scene.cursorId) {
        const target = [...svg.querySelectorAll("[data-id]")].find((x) => x.getAttribute("data-id") === scene.cursorId) as unknown as HTMLElement | undefined;
        target?.focus?.();
      }
    },
    destroy() {
      host.replaceChildren();
      current = null;
    },
  };
}
