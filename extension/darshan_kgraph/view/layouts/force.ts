import { sortNodes } from "../model.ts";
import type { GraphModel, Positions } from "../types.ts";

const ITERATIONS = 260;
const IDEAL = 130;

/** A fixed-step force layout. No randomness: start positions come from the sorted order, so output repeats. */
export function forceLayout(model: GraphModel): Positions {
  const nodes = sortNodes(model.nodes);
  const n = nodes.length;
  const out: Positions = new Map();
  if (n === 0) return out;
  if (n === 1) return out.set(nodes[0]!.id, { x: 0, y: 0 });

  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const x = nodes.map((_, i) => 160 * Math.cos((2 * Math.PI * i) / n));
  const y = nodes.map((_, i) => 160 * Math.sin((2 * Math.PI * i) / n));
  const links = model.edges.flatMap((e) => (index.has(e.from) && index.has(e.to) ? [[index.get(e.from)!, index.get(e.to)!] as const] : []));

  for (let step = 0; step < ITERATIONS; step++) {
    const dx = new Array<number>(n).fill(0);
    const dy = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let vx = x[i]! - x[j]!;
        let vy = y[i]! - y[j]!;
        let d = Math.hypot(vx, vy);
        if (d < 0.01) {
          vx = (i - j) * 0.01;
          vy = 0.01;
          d = Math.hypot(vx, vy);
        }
        const push = (IDEAL * IDEAL) / d;
        dx[i]! += (vx / d) * push;
        dy[i]! += (vy / d) * push;
        dx[j]! -= (vx / d) * push;
        dy[j]! -= (vy / d) * push;
      }
    }
    for (const [a, b] of links) {
      const vx = x[a]! - x[b]!;
      const vy = y[a]! - y[b]!;
      const d = Math.max(Math.hypot(vx, vy), 0.01);
      const pull = (d * d) / IDEAL;
      dx[a]! -= (vx / d) * pull;
      dy[a]! -= (vy / d) * pull;
      dx[b]! += (vx / d) * pull;
      dy[b]! += (vy / d) * pull;
    }
    const cooling = 40 * (1 - step / ITERATIONS) + 0.5;
    for (let i = 0; i < n; i++) {
      dx[i]! -= x[i]! * 0.9; // gravity towards the centre
      dy[i]! -= y[i]! * 0.9;
      const d = Math.max(Math.hypot(dx[i]!, dy[i]!), 0.01);
      const move = Math.min(d, cooling);
      x[i]! += (dx[i]! / d) * move;
      y[i]! += (dy[i]! / d) * move;
    }
  }
  nodes.forEach((node, i) => out.set(node.id, { x: Math.round(x[i]! * 10) / 10, y: Math.round(y[i]! * 10) / 10 }));
  return out;
}
