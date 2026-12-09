// The all-sessions graph: one node per session (live and archived), linked when the Jaccard similarity of
// their top words reaches the link threshold. No embeddings.
import { jaccard, sharedWords } from "../core/profile.ts";
import type { GraphModel } from "../view/types.ts";

export const MAX_VIEW_SESSIONS = 200;

export type SessionSource = "live" | "archived";

export interface SessionNode {
  /** The node's id in the graph: session id and root address together (see sessionKey). */
  key: string;
  sessionId: string;
  rootAddress: string;
  title: string;
  source: SessionSource;
  writtenAt: number;
  topicCount: number;
  topWords: string[];
  active: boolean;
  /** Session cluster number from the profile (see core/cluster.ts). Absent until clusters are computed. */
  cCluster?: number;
}

export interface SessionLink {
  id: string;
  from: string;
  to: string;
  score: number;
  shared: string[];
}

/**
 * At most 200 sessions: the active session first, then live sessions (newest first), then the newest archived
 * ones. Returns how many were left out.
 */
export function pickSessions(live: SessionNode[], archived: SessionNode[], activeId: string | null, max = MAX_VIEW_SESSIONS): { nodes: SessionNode[]; leftOut: number } {
  const byNewest = (a: SessionNode, b: SessionNode) => b.writtenAt - a.writtenAt || a.key.localeCompare(b.key);
  const all = [...live.map((n) => ({ ...n, active: n.source === "live" && n.sessionId === activeId })), ...archived.map((n) => ({ ...n, active: false }))];
  const active = all.filter((n) => n.active);
  const rest = [...live.filter((n) => !(n.source === "live" && n.sessionId === activeId)).sort(byNewest), ...archived.slice().sort(byNewest)].map((n) => ({ ...n, active: false }));
  const ordered = [...active, ...rest];
  return { nodes: ordered.slice(0, max), leftOut: Math.max(0, ordered.length - max) };
}

/** Links between every pair whose score is at least the threshold. A score of 0 never links. */
export function sessionLinks(nodes: SessionNode[], threshold: number): SessionLink[] {
  const out: SessionLink[] = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      const score = jaccard(a.topWords, b.topWords);
      if (score <= 0 || score < threshold) continue;
      out.push({ id: `${a.key} ${b.key}`, from: a.key, to: b.key, score, shared: sharedWords(a.topWords, b.topWords) });
    }
  }
  return out;
}

/** The same graph in the shape the registered layouts take. */
export function toLayoutModel(nodes: SessionNode[], links: SessionLink[]): GraphModel {
  const active = nodes.find((n) => n.active);
  return {
    nodes: nodes.map((n) => ({ id: n.key, label: n.title || "(no title)", definition: "", origin: n.source === "live" ? "session" : "general" })),
    edges: links.map((l) => ({ id: l.id, from: l.from, to: l.to, type: "RELATED_TO", origin: "general", evidence: "" })),
    ...(active ? { mainTopic: active.key } : {}),
  };
}

/** Number of sessions in each cluster; a cluster of one is not a group and is drawn without a cluster colour. */
export function clusterSizes(nodes: readonly SessionNode[]): Map<number, number> {
  const sizes = new Map<number, number>();
  for (const n of nodes) if (n.cCluster !== undefined) sizes.set(n.cCluster, (sizes.get(n.cCluster) ?? 0) + 1);
  return sizes;
}

/** The colour slot of a cluster: one of CLUSTER_TONES, by number, so a cluster keeps its colour while its number does. */
export const CLUSTER_TONES = 8;
export function clusterTone(id: number): number {
  return (id - 1) % CLUSTER_TONES;
}

export interface SessionDetails {
  title: string;
  rootAddress: string;
  sourceText: string;
  writtenAt: number;
  topicCount: number;
  topWords: string[];
  cCluster?: number;
  linked: { key: string; title: string; score: number; shared: string[] }[];
}

export function sessionDetails(id: string, nodes: SessionNode[], links: SessionLink[]): SessionDetails | null {
  const n = nodes.find((x) => x.key === id);
  if (!n) return null;
  const title = (key: string) => nodes.find((x) => x.key === key)?.title || "(no title)";
  const linked = links
    .filter((l) => l.from === id || l.to === id)
    .map((l) => {
      const other = l.from === id ? l.to : l.from;
      return { key: other, title: title(other), score: l.score, shared: l.shared };
    })
    .sort((a, b) => b.score - a.score);
  return { title: n.title || "(no title)", rootAddress: n.rootAddress, sourceText: n.source === "live" ? "Live session" : "Archived session", writtenAt: n.writtenAt, topicCount: n.topicCount, topWords: n.topWords, ...(n.cCluster !== undefined ? { cCluster: n.cCluster } : {}), linked };
}

/** Node radius grows with the topic count (square-root scale), from 12 to 34. */
export function nodeRadius(topicCount: number): number {
  return Math.round(12 + 22 * Math.sqrt(Math.min(30, Math.max(0, topicCount)) / 30));
}
