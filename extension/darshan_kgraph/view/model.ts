import { fold } from "../core/text.ts";
import { RELATION_TYPES, TOPIC_STATUSES, type OntologyRecord, type Origin } from "../core/types.ts";
import { STATUS_INFO } from "./styles.ts";
import type { Filters, GEdge, GNode, GraphModel, ViewKind } from "./types.ts";

export function defaultFilters(): Filters {
  return { origins: ["session", "general"], relationTypes: [...RELATION_TYPES], statuses: [...TOPIC_STATUSES, "none"] };
}

export function sortNodes<T extends { id: string; label: string }>(nodes: T[]): T[] {
  return [...nodes].sort((a, b) => fold(a.label).localeCompare(fold(b.label)) || a.id.localeCompare(b.id));
}

export function hasPath(record: OntologyRecord): boolean {
  return record.topics.some((t) => t.status !== undefined) && (record.path?.steps.length ?? 0) > 0;
}

/**
 * The graph for one view. Ontology view: every topic and relation. Learning path view: topics that have a
 * status, joined by the path's "leads to" steps. Filters hide topics and relations; an edge never outlives an end.
 */
export function buildModel(record: OntologyRecord, view: ViewKind, filters: Filters): GraphModel {
  const origins = new Set<Origin>(filters.origins);
  const statuses = new Set<string>(filters.statuses);
  const types = new Set<string>(filters.relationTypes);

  const nodes: GNode[] = [];
  for (const t of record.topics) {
    if (view === "path" && t.status === undefined) continue;
    if (!origins.has(t.origin)) continue;
    if (!statuses.has(t.status ?? "none")) continue;
    nodes.push({ id: t.id, label: t.label, definition: t.definition, origin: t.origin, ...(t.status ? { status: t.status } : {}), ...(t.onPath ? { onPath: true } : {}) });
  }
  const visible = new Set(nodes.map((n) => n.id));

  const edges: GEdge[] = [];
  if (view === "ontology") {
    for (const r of record.relations) {
      if (!visible.has(r.from) || !visible.has(r.to) || !types.has(r.type) || !origins.has(r.origin)) continue;
      edges.push({ id: r.id, from: r.from, to: r.to, type: r.type, origin: r.origin, evidence: r.evidence });
    }
  } else {
    for (const s of record.path?.steps ?? []) {
      if (!visible.has(s.from) || !visible.has(s.to)) continue;
      edges.push({ id: `${s.from}|LEADS_TO|${s.to}`, from: s.from, to: s.to, type: "LEADS_TO", origin: "path", evidence: "" });
    }
  }
  return { nodes: sortNodes(nodes), edges, ...(record.mainTopic && visible.has(record.mainTopic) ? { mainTopic: record.mainTopic } : {}) };
}

/** Ids joined to `id` by an edge in either direction, in label order. */
export function neighborIds(model: GraphModel, id: string): string[] {
  const out = new Set<string>();
  for (const e of model.edges) {
    if (e.from === id) out.add(e.to);
    else if (e.to === id) out.add(e.from);
  }
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  return sortNodes([...out].map((x) => byId.get(x)).filter((n): n is GNode => !!n)).map((n) => n.id);
}

export interface TopicDetails {
  id: string;
  label: string;
  originText: string;
  statusText: string;
  addedByPath: boolean;
  definition: string;
  relations: { direction: "out" | "in"; typeText: string; otherLabel: string; evidence: string }[];
}

/** Everything the Details tab shows, from the saved record (not the filtered view). */
export function topicDetails(record: OntologyRecord, id: string): TopicDetails | null {
  const t = record.topics.find((x) => x.id === id);
  if (!t) return null;
  const labels = new Map(record.topics.map((x) => [x.id, x.label]));
  const relations: TopicDetails["relations"] = [];
  for (const r of record.relations) {
    if (r.from === id) relations.push({ direction: "out", typeText: r.type, otherLabel: labels.get(r.to) ?? r.to, evidence: r.evidence });
    else if (r.to === id) relations.push({ direction: "in", typeText: r.type, otherLabel: labels.get(r.from) ?? r.from, evidence: r.evidence });
  }
  return {
    id: t.id,
    label: t.label,
    originText: t.origin === "session" ? "Discussed in the session" : "General knowledge",
    statusText: t.status ? STATUS_INFO[t.status].label : "No status",
    addedByPath: t.onPath === true,
    definition: t.definition,
    relations,
  };
}
