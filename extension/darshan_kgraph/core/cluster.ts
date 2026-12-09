// Session clusters: Louvain community detection over the sessions' top words. Pure: no chrome, DOM, store or
// engine imports. Two sessions are linked when the Jaccard similarity of their top words reaches
// CLUSTER_LINK_FLOOR; the score is the link weight. Every session gets a cluster number (cCluster), a session
// with no link is a cluster of its own. The result depends only on the input, never on its order.
//
// Seeded (at Update): every session starts in the cluster it already has, so the grouping stays close to the
// last one and cluster numbers carry over. Fresh (Re-evaluate clusters): every session starts alone, stored
// numbers are ignored, and clusters are numbered from 1, largest first.

export const CLUSTER_LINK_FLOOR = 0.15;
/** Upper bounds that keep a run short whatever the input; Louvain settles long before them on real data. */
const MAX_LEVELS = 20;
const MAX_PASSES = 50;

export interface ClusterInput {
  /** Unique key of the session (session id and root address together). */
  key: string;
  topWords: readonly string[];
  /** The cluster the session has now. Used only by a seeded run. */
  cCluster?: number;
}

interface Edge {
  a: number;
  b: number;
  w: number;
}

/** Links of sessions whose word sets overlap, with their Jaccard score. Only pairs that share a word are compared. */
export function clusterEdges(sets: Set<string>[], floor = CLUSTER_LINK_FLOOR): Edge[] {
  const byWord = new Map<string, number[]>();
  sets.forEach((s, i) => {
    for (const w of s) {
      const list = byWord.get(w);
      if (list) list.push(i);
      else byWord.set(w, [i]);
    }
  });
  const shared = new Map<number, number>();
  const n = sets.length;
  for (const list of byWord.values()) {
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const k = list[x]! * n + list[y]!;
        shared.set(k, (shared.get(k) ?? 0) + 1);
      }
    }
  }
  const out: Edge[] = [];
  for (const [k, common] of shared) {
    const a = Math.floor(k / n);
    const b = k % n;
    const w = common / (sets[a]!.size + sets[b]!.size - common);
    if (w >= floor) out.push({ a, b, w });
  }
  return out.sort((p, q) => p.a - q.a || p.b - q.b);
}

/** Louvain on a weighted graph, starting from `initial`. Returns a community index per node. */
export function louvain(n: number, edges: readonly Edge[], initial: readonly number[]): number[] {
  // Level graph: neighbours (i != j) and self-loop weight, where a self-loop holds twice the weight inside a group.
  let adj: Map<number, number>[] = Array.from({ length: n }, () => new Map());
  let self = new Array<number>(n).fill(0);
  for (const { a, b, w } of edges) {
    adj[a]!.set(b, (adj[a]!.get(b) ?? 0) + w);
    adj[b]!.set(a, (adj[b]!.get(a) ?? 0) + w);
  }
  let start = [...initial];
  let membership = Array.from({ length: n }, (_, i) => i); // original node -> node of the current level

  for (let level = 0; level < MAX_LEVELS; level++) {
    const size = adj.length;
    const k = adj.map((m, i) => [...m.values()].reduce((s, w) => s + w, self[i]!));
    const m2 = k.reduce((s, x) => s + x, 0);
    const comm = [...start];
    const tot = new Map<number, number>();
    for (let i = 0; i < size; i++) tot.set(comm[i]!, (tot.get(comm[i]!) ?? 0) + k[i]!);

    if (m2 > 0) {
      for (let pass = 0; pass < MAX_PASSES; pass++) {
        let moved = false;
        for (let i = 0; i < size; i++) {
          const own = comm[i]!;
          const weights = new Map<number, number>();
          for (const [j, w] of adj[i]!) weights.set(comm[j]!, (weights.get(comm[j]!) ?? 0) + w);
          tot.set(own, tot.get(own)! - k[i]!);
          const gain = (c: number) => (weights.get(c) ?? 0) - ((tot.get(c) ?? 0) * k[i]!) / m2;
          let best = own;
          let bestGain = gain(own);
          for (const c of [...weights.keys()].sort((x, y) => x - y)) {
            const g = gain(c);
            if (g > bestGain + 1e-12) {
              best = c;
              bestGain = g;
            }
          }
          tot.set(best, (tot.get(best) ?? 0) + k[i]!);
          if (best !== own) {
            comm[i] = best;
            moved = true;
          }
        }
        if (!moved) break;
      }
    }

    // Compact the communities of this level, in order of first appearance.
    const index = new Map<number, number>();
    for (const c of comm) if (!index.has(c)) index.set(c, index.size);
    membership = membership.map((v) => index.get(comm[v]!)!);
    if (index.size === size) break;

    // Next level: one node per community.
    const next: Map<number, number>[] = Array.from({ length: index.size }, () => new Map());
    const nextSelf = new Array<number>(index.size).fill(0);
    for (let i = 0; i < size; i++) {
      const ci = index.get(comm[i]!)!;
      nextSelf[ci] += self[i]!;
      for (const [j, w] of adj[i]!) {
        const cj = index.get(comm[j]!)!;
        if (ci === cj) nextSelf[ci] += w;
        else next[ci]!.set(cj, (next[ci]!.get(cj) ?? 0) + w);
      }
    }
    adj = next;
    self = nextSelf;
    start = Array.from({ length: index.size }, (_, i) => i);
  }
  return membership;
}

/** Cluster number of every session, by key. */
export function clusterSessions(items: readonly ClusterInput[], { seeded }: { seeded: boolean }): Map<string, number> {
  const sorted = [...items].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const sets = sorted.map((s) => new Set(s.topWords));
  const edges = clusterEdges(sets);

  // Seeded: sessions that share a stored number start together; the others start alone. A session with no link
  // left starts alone too, since Louvain never moves a node without links and it would stay in a stale group.
  const linked = new Set(edges.flatMap((e) => [e.a, e.b]));
  const seedOf = new Map<number, number>();
  const initial = sorted.map((s, i) => {
    if (!seeded || s.cCluster === undefined || !linked.has(i)) return i;
    if (!seedOf.has(s.cCluster)) seedOf.set(s.cCluster, i);
    return seedOf.get(s.cCluster)!;
  });
  const comm = louvain(sorted.length, edges, initial);

  // Groups, largest first, then by their first key.
  const groups = new Map<number, number[]>();
  comm.forEach((c, i) => {
    const g = groups.get(c);
    if (g) g.push(i);
    else groups.set(c, [i]);
  });
  const ordered = [...groups.values()].sort((a, b) => b.length - a.length || a[0]! - b[0]!);

  const out = new Map<string, number>();
  if (!seeded) {
    ordered.forEach((g, n) => g.forEach((i) => out.set(sorted[i]!.key, n + 1)));
    return out;
  }
  // Seeded: a group keeps the stored number most of its members had, unless a larger group took it already.
  const previous = sorted.map((s) => s.cCluster).filter((c): c is number => c !== undefined);
  let nextId = Math.max(0, ...previous) + 1;
  const used = new Set<number>();
  for (const g of ordered) {
    const votes = new Map<number, number>();
    for (const i of g) {
      const c = sorted[i]!.cCluster;
      if (c !== undefined) votes.set(c, (votes.get(c) ?? 0) + 1);
    }
    const pick = [...votes.entries()].filter(([c]) => !used.has(c)).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
    const id = pick ?? nextId++;
    used.add(id);
    for (const i of g) out.set(sorted[i]!.key, id);
  }
  return out;
}

/**
 * Clusters archived sessions against the live clusters, which do not change. An archived session joins the live
 * cluster it links to most strongly (the sum of its link weights to that cluster's sessions; the lower number
 * wins a tie). The archived sessions that link to no live session are clustered among themselves with Louvain
 * (seeded or fresh, like the live run) and get numbers no live cluster uses: seeded, a group keeps its stored
 * number when that number is still free; fresh, numbers follow the highest live number.
 */
export function clusterAgainst(archived: readonly ClusterInput[], live: ReadonlyMap<string, { topWords: readonly string[]; cCluster: number }>, { seeded }: { seeded: boolean }): Map<string, number> {
  const out = new Map<string, number>();
  const liveList = [...live.values()];
  const liveSets = liveList.map((l) => new Set(l.topWords));
  const rest: ClusterInput[] = [];
  for (const a of [...archived].sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0))) {
    const mine = new Set(a.topWords);
    const pull = new Map<number, number>();
    liveSets.forEach((set, i) => {
      let common = 0;
      for (const w of mine) if (set.has(w)) common += 1;
      if (!common) return;
      const w = common / (mine.size + set.size - common);
      if (w >= CLUSTER_LINK_FLOOR) pull.set(liveList[i]!.cCluster, (pull.get(liveList[i]!.cCluster) ?? 0) + w);
    });
    const best = [...pull.entries()].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0];
    if (best) out.set(a.key, best[0]);
    else rest.push(a);
  }
  const taken = new Set(liveList.map((l) => l.cCluster));
  let nextId = Math.max(0, ...taken) + 1;
  const among = clusterSessions(rest, { seeded });
  const renumber = new Map<number, number>();
  for (const a of rest) {
    const id = among.get(a.key)!;
    if (!renumber.has(id)) {
      const keep = seeded && !taken.has(id) ? id : nextId++;
      taken.add(keep);
      if (keep >= nextId) nextId = keep + 1;
      renumber.set(id, keep);
    }
    out.set(a.key, renumber.get(id)!);
  }
  return out;
}

/** A cluster's letter: 1 is A, 26 is Z, 27 is AA. */
export function clusterLetter(id: number): string {
  let n = Math.max(1, Math.floor(id));
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** The words most of a cluster's sessions share, most common first (first appearance breaks ties). */
export function clusterWords(members: readonly { topWords: readonly string[] }[], limit = 3): string[] {
  const count = new Map<string, { n: number; first: number }>();
  let order = 0;
  for (const m of members) {
    for (const w of new Set(m.topWords)) {
      const e = count.get(w);
      if (e) e.n += 1;
      else count.set(w, { n: 1, first: order++ });
    }
  }
  return [...count.entries()]
    .filter(([, e]) => e.n > 1)
    .sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first)
    .slice(0, limit)
    .map(([w]) => w);
}
