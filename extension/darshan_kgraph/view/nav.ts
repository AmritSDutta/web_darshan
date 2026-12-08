import { neighborIds, sortNodes } from "./model.ts";
import type { GraphModel } from "./types.ts";

export type Intent =
  | { type: "cursor"; id: string }
  | { type: "anchor"; id: string | null }
  | { type: "select"; id: string }
  | null;

/** The next entry in a list, wrapping around. With no current entry, forward starts at the first. */
export function nextInCycle(list: string[], current: string | null, dir: 1 | -1): string | null {
  if (list.length === 0) return null;
  const i = current === null ? -1 : list.indexOf(current);
  if (i === -1) return dir > 0 ? list[0]! : list[list.length - 1]!;
  return list[(i + dir + list.length) % list.length]!;
}

/**
 * Keyboard rules of the graph. Enter focuses a topic's relations, Space selects it, Escape clears the focus,
 * and the arrow keys move between topics: between the related ones after Enter, between all of them otherwise.
 */
export function keyIntent(key: string, ctx: { model: GraphModel; cursorId: string | null; anchorId: string | null }): Intent {
  const { model, cursorId, anchorId } = ctx;
  switch (key) {
    case "Enter":
      return cursorId ? { type: "anchor", id: cursorId === anchorId ? null : cursorId } : null;
    case " ":
    case "Spacebar":
      return cursorId ? { type: "select", id: cursorId } : null;
    case "Escape":
      return anchorId ? { type: "anchor", id: null } : null;
    case "ArrowRight":
    case "ArrowDown":
    case "ArrowLeft":
    case "ArrowUp": {
      const dir = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
      const list = anchorId && model.nodes.some((n) => n.id === anchorId) ? [anchorId, ...neighborIds(model, anchorId)] : sortNodes(model.nodes).map((n) => n.id);
      const next = nextInCycle(list, cursorId, dir);
      return next ? { type: "cursor", id: next } : null;
    }
    default:
      return null;
  }
}
