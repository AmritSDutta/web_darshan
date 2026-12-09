// Node centralities of one ontology, and the ranking of topics worth probing with deeper questions.
// Pure: no chrome, DOM, provider or engine imports. The graph is treated as undirected and unweighted;
// relations and learning path steps both count as edges, repeated links between two topics count once.
import { MAX_QUESTION_TOPICS, QUESTION_TOPIC_SHARE } from "./limits.ts";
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
 * min-max scaled over the given topics. Results keep the order of the input.
 */
export function probeScores(centralities: TopicCentrality[]): number[] {
  const bet = scale(centralities.map((c) => c.betweenness));
  const clo = scale(centralities.map((c) => c.closeness));
  const deg = scale(centralities.map((c) => c.degree));
  return centralities.map((_, i) => Number((PROBE_WEIGHTS.betweenness * bet[i] + PROBE_WEIGHTS.closeness * clo[i] + PROBE_WEIGHTS.degree * deg[i]).toFixed(4)));
}

/** The four properties written to a :Term node of the mirror, under the same names. */
export interface TopicMetrics {
  id: string;
  cDegree: number;
  cCloseness: number;
  cBetweenness: number;
  cProbeScore: number;
}

type Graph = Pick<OntologyRecord, "topics" | "relations" | "path">;

/** All topics of the record with their four properties, in record order. */
export function topicMetrics(record: Graph): TopicMetrics[] {
  const centralities = computeCentralities(record);
  const scores = probeScores(centralities);
  return centralities.map((c, i) => ({ id: c.id, cDegree: c.degree, cCloseness: c.closeness, cBetweenness: c.betweenness, cProbeScore: scores[i] }));
}

/**
 * The topics Suggest questions writes for: the top share of topics by cProbeScore (rounded up), at most
 * MAX_QUESTION_TOPICS, highest first. Ties keep the order of the record.
 */
export function selectProbeTopics(record: Graph, limit = MAX_QUESTION_TOPICS, share = QUESTION_TOPIC_SHARE): TopicMetrics[] {
  const count = Math.min(limit, Math.ceil(share * record.topics.length));
  return topicMetrics(record)
    .map((m, i) => ({ m, i }))
    .sort((a, b) => b.m.cProbeScore - a.m.cProbeScore || a.i - b.i)
    .slice(0, count)
    .map((x) => x.m);
}

/**
 * How much a topic matters for ordering lists, higher first: its own cProbeScore. An unknown unknown is joined
 * to one covered topic and has no standing of its own, so it takes the best score among the covered topics it
 * is joined to (its own score when it is joined to none).
 */
export function topicPriorities(record: Graph): Map<string, number> {
  const score = new Map(topicMetrics(record).map((m) => [m.id, m.cProbeScore]));
  const status = new Map(record.topics.map((t) => [t.id, t.status]));
  const priority = new Map(score);
  const edges = [...record.relations.map((r) => [r.from, r.to] as const), ...(record.path?.steps ?? []).map((s) => [s.from, s.to] as const)];
  const best = new Map<string, number>();
  for (const [a, b] of edges) {
    for (const [uu, other] of [[a, b], [b, a]] as const) {
      if (status.get(uu) !== "unknown_unknown" || status.get(other) !== "covered") continue;
      best.set(uu, Math.max(best.get(uu) ?? 0, score.get(other) ?? 0));
    }
  }
  for (const [id, v] of best) priority.set(id, v);
  return priority;
}

/**
 * The record's topics by cProbeScore, highest first, the order Suggest questions chose them in. Equal scores go by
 * label (case and accents folded), then id, so the order is stable.
 */
export function topicsByProbeScore<T extends Graph["topics"][number]>(record: Graph & { topics: T[] }): T[] {
  const score = new Map(topicMetrics(record).map((m) => [m.id, m.cProbeScore]));
  const label = (t: T) => t.label.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  return [...record.topics].sort((a, b) => (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) || label(a).localeCompare(label(b)) || a.id.localeCompare(b.id));
}
