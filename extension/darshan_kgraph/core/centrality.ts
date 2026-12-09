// Node centralities of one ontology, and the ranking of topics worth probing with deeper questions.
// Pure: no chrome, DOM, provider or engine imports. The graph is treated as undirected and unweighted;
// relations and learning path steps both count as edges, repeated links between two topics count once.
import type { OntologyRecord } from "./types.ts";

export interface TopicCentrality {
  id: string;
  /** Number of distinct neighbours. */
  degree: number;
  /** Wasserman-Faust closeness: safe on disconnected graphs, 0 for an isolated topic. */
  closeness: number;
  /** Brandes betweenness, halved because the graph is undirected. */
  betweenness: number;
}

const round6 = (n: number) => Number(n.toFixed(6));

export function computeCentralities(record: Pick<OntologyRecord, "topics" | "relations" | "path">): TopicCentrality[] {
  const ids = record.topics.map((t) => t.id);
  const n = ids.length;
  const index = new Map(ids.map((id, i) => [id, i]));
  const adjacency: Set<number>[] = ids.map(() => new Set());
  const link = (from: string, to: string) => {
    const a = index.get(from);
    const b = index.get(to);
    if (a === undefined || b === undefined || a === b) return;
    adjacency[a].add(b);
    adjacency[b].add(a);
  };
  for (const r of record.relations) link(r.from, r.to);
  for (const s of record.path?.steps ?? []) link(s.from, s.to);

  const closeness = new Array<number>(n).fill(0);
  const betweenness = new Array<number>(n).fill(0);

  for (let s = 0; s < n; s++) {
    const order: number[] = [];
    const predecessors: number[][] = Array.from({ length: n }, () => []);
    const sigma = new Array<number>(n).fill(0);
    const dist = new Array<number>(n).fill(-1);
    const delta = new Array<number>(n).fill(0);
    sigma[s] = 1;
    dist[s] = 0;
    const queue = [s];
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head];
      order.push(v);
      for (const w of adjacency[v]) {
        if (dist[w] < 0) {
          dist[w] = dist[v] + 1;
          queue.push(w);
        }
        if (dist[w] === dist[v] + 1) {
          sigma[w] += sigma[v];
          predecessors[w].push(v);
        }
      }
    }

    // order holds exactly the reachable topics, the source first.
    const reachable = order.length - 1;
    let distanceSum = 0;
    for (const v of order) distanceSum += dist[v];
    if (reachable > 0 && n > 1) closeness[s] = round6((reachable * reachable) / ((n - 1) * distanceSum));

    for (let i = order.length - 1; i >= 0; i--) {
      const w = order[i];
      for (const v of predecessors[w]) delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
      if (w !== s) betweenness[w] += delta[w];
    }
  }

  return ids.map((id, i) => ({ id, degree: adjacency[i].size, closeness: closeness[i], betweenness: round6(betweenness[i] / 2) }));
}

export type ProbeAngle = "bridge" | "core" | "hub";

export interface ProbeTopic {
  id: string;
  label: string;
  probeScore: number;
  probeAngle: ProbeAngle;
  /** A starting point for the question, not a finished one. */
  question: string;
}

export const PROBE_WEIGHTS = { betweenness: 0.45, closeness: 0.35, degree: 0.2 } as const;

/** Min-max scaling to 0..1; a metric that is the same everywhere becomes 0. */
function scale(values: number[]): number[] {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  return values.map((v) => (span === 0 ? 0 : (v - min) / span));
}

/**
 * The balanced, bridge-first score of each topic: 0.45 * betweenness + 0.35 * closeness + 0.2 * degree, each
 * min-max scaled over the given topics. The angle is the weighted part that contributes most: a bridge between
 * clusters, a core of the design, or a hub. Results keep the order of the input.
 */
export function probeScores(centralities: TopicCentrality[]): { score: number; angle: ProbeAngle }[] {
  const bet = scale(centralities.map((c) => c.betweenness));
  const clo = scale(centralities.map((c) => c.closeness));
  const deg = scale(centralities.map((c) => c.degree));
  return centralities.map((_, i) => {
    const b = PROBE_WEIGHTS.betweenness * bet[i];
    const c = PROBE_WEIGHTS.closeness * clo[i];
    const d = PROBE_WEIGHTS.degree * deg[i];
    return { score: Number((b + c + d).toFixed(4)), angle: b >= c && b >= d ? "bridge" : c >= d ? "core" : "hub" };
  });
}

/** Ranks topics by their probe score, highest first. Ties keep the order of the record. */
export function rankProbeTopics(record: Pick<OntologyRecord, "topics" | "relations" | "path">, limit = 3): ProbeTopic[] {
  const scores = probeScores(computeCentralities(record));
  return record.topics
    .map((t, i) => {
      const { score, angle } = scores[i];
      const question =
        angle === "bridge"
          ? `How does "${t.label}" link different parts of this topic, and what changes at that boundary?`
          : angle === "core"
            ? `Why is "${t.label}" central here, and what do the other topics assume about it?`
            : `What concrete cases, variants or edge cases attach to "${t.label}"?`;
      return { id: t.id, label: t.label, probeScore: score, probeAngle: angle, question };
    })
    .sort((a, b) => b.probeScore - a.probeScore)
    .slice(0, limit);
}
