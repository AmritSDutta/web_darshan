// Deterministic topological order of a learning path (Kahn's algorithm with a sorted ready list).
// Ties are broken by status (missed_prior, unknown_unknown, covered, cover_next, then no status) and then by
// topic id (and, when a weight is given, the higher weight first before the id), so the same steps and topics always give the same order, whatever order the steps came in.
import type { PathStep, TopicStatus } from "./types.ts";

export const STATUS_PRIORITY: Record<TopicStatus, number> = { missed_prior: 0, unknown_unknown: 1, covered: 2, cover_next: 3 };
const NO_STATUS = 4;

export interface PathOrder {
  /** Steps sorted by the position of their ends. */
  steps: PathStep[];
  /** Topic ids from the suggested start (index 0, shown as 1) to the suggested end. */
  nodes: string[];
}

/**
 * Returns null when the steps form a loop. `alsoNodes` are topics to place even when no step uses them (the
 * Learning path view shows every topic with a status); with no step they wait for nothing, so the tie-break
 * places them.
 */
export function orderPath(steps: PathStep[], statusOf: (id: string) => TopicStatus | undefined = () => undefined, alsoNodes: string[] = [], weightOf: (id: string) => number = () => 0): PathOrder | null {
  const rank = (id: string) => {
    const s = statusOf(id);
    return s ? STATUS_PRIORITY[s] : NO_STATUS;
  };
  const before = (a: string, b: string) => rank(a) - rank(b) || weightOf(b) - weightOf(a) || (a < b ? -1 : a > b ? 1 : 0);
  const nodes = [...new Set([...steps.flatMap((s) => [s.from, s.to]), ...alsoNodes])];
  const indeg = new Map(nodes.map((n) => [n, 0]));
  const out = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const s of steps) {
    indeg.set(s.to, indeg.get(s.to)! + 1);
    out.get(s.from)!.push(s.to);
  }
  const ready = nodes.filter((n) => indeg.get(n) === 0).sort(before);
  const order: string[] = [];
  while (ready.length) {
    const n = ready.shift()!;
    order.push(n);
    for (const m of out.get(n)!) {
      const d = indeg.get(m)! - 1;
      indeg.set(m, d);
      if (d === 0) {
        ready.push(m);
        ready.sort(before);
      }
    }
  }
  if (order.length !== nodes.length) return null;
  const pos = new Map(order.map((n, i) => [n, i]));
  const sorted = [...steps].sort((a, b) => pos.get(a.from)! - pos.get(b.from)! || pos.get(a.to)! - pos.get(b.to)!);
  return { steps: sorted, nodes: order };
}
