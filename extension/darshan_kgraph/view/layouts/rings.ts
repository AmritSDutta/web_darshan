import { neighborIds, sortNodes } from "../model.ts";
import type { GraphModel, Positions } from "../types.ts";

const RING_STEP = 120;
const MIN_ARC = 78;

/** Main topic in the centre, other topics on rings by number of hops from it. */
export function ringsLayout(model: GraphModel): Positions {
  const out: Positions = new Map();
  if (model.nodes.length === 0) return out;

  const degree = new Map(model.nodes.map((n) => [n.id, neighborIds(model, n.id).length]));
  const sorted = sortNodes(model.nodes);
  const centre =
    (model.mainTopic && model.nodes.find((n) => n.id === model.mainTopic)) ||
    [...sorted].sort((a, b) => (degree.get(b.id)! - degree.get(a.id)!) || (Number(b.origin === "session") - Number(a.origin === "session")))[0]!;

  const depth = new Map<string, number>([[centre.id, 0]]);
  const queue = [centre.id];
  while (queue.length) {
    const id = queue.shift()!;
    for (const next of neighborIds(model, id)) {
      if (!depth.has(next)) {
        depth.set(next, depth.get(id)! + 1);
        queue.push(next);
      }
    }
  }
  const maxDepth = Math.max(...depth.values());
  const rings: string[][] = [];
  for (const n of sorted) {
    const d = depth.get(n.id) ?? maxDepth + 1; // topics with no path to the centre go on the outer ring
    (rings[d] ??= []).push(n.id);
  }

  out.set(centre.id, { x: 0, y: 0 });
  let previous = 0;
  rings.forEach((ids, d) => {
    if (d === 0 || !ids) return;
    // Session topics first, then general ones, each in label order, so the picture is stable.
    const ordered = [...ids].sort((a, b) => Number(model.nodes.find((n) => n.id === b)!.origin === "session") - Number(model.nodes.find((n) => n.id === a)!.origin === "session"));
    const radius = Math.max(previous + RING_STEP, (ordered.length * MIN_ARC) / (2 * Math.PI));
    previous = radius;
    ordered.forEach((id, i) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * i) / ordered.length;
      out.set(id, { x: round(radius * Math.cos(angle)), y: round(radius * Math.sin(angle)) });
    });
  });
  return out;
}

const round = (n: number) => Math.round(n * 10) / 10;
