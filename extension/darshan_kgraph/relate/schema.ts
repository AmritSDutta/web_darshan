import { RELATION_TYPES, type OntologyRecord, type RelationType } from "../core/types.ts";

/** Relationship names come from this fixed map, never from data. */
export const REL_NAME: Record<RelationType | "LEADS_TO", string> = {
  REQUIRES: "REQUIRES",
  USES: "USES",
  IS_A: "IS_A",
  PART_OF: "PART_OF",
  CAUSES: "CAUSES",
  CONTRASTS_WITH: "CONTRASTS_WITH",
  RELATED_TO: "RELATED_TO",
  LEADS_TO: "LEADS_TO",
};

/** The mirror schema, as described to the model in the query tool. */
export const MIRROR_SCHEMA = [
  "(:Source {sessionId, title, mainTopic}) one node for the session.",
  "(:Term {id, label, definition, details, origin, status, onPath, sessionId}) one node per topic; details is a list of up to three general-knowledge sentences. origin is 'session' or 'general'; status is 'covered', 'missed_prior', 'cover_next' or absent.",
  "(:Term)-[:MENTIONED_IN]->(:Source) for every topic discussed in the session (origin 'session').",
  `(:Term)-[:${RELATION_TYPES.join("|")} {origin, evidence, sessionId}]->(:Term) for the ontology relations.`,
  "(:Term)-[:LEADS_TO {step, sessionId}]->(:Term) for the learning path, from prerequisite to dependent; step is the 1-based order.",
].join("\n");

export interface Statement {
  query: string;
  params: Record<string, unknown>;
}

const props = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

/**
 * Statements that build the mirror of one record. Each is self-contained: no variable crosses statements,
 * every relationship insert binds its ends again with MATCH, and every value is a parameter.
 */
export function seedStatements(record: OntologyRecord, title: string): Statement[] {
  const sid = record.sessionId;
  const out: Statement[] = [{ query: "MATCH (n) DETACH DELETE n", params: {} }];
  const labels = new Map(record.topics.map((t) => [t.id, t.label]));
  out.push({ query: "CREATE (s:Source $props)", params: { props: props({ sessionId: sid, title, mainTopic: record.mainTopic ? labels.get(record.mainTopic) : undefined }) } });
  out.push({
    query: "UNWIND $rows AS row CREATE (t:Term) SET t = row",
    params: { rows: record.topics.map((t) => props({ id: t.id, label: t.label, definition: t.definition, details: t.details, origin: t.origin, status: t.status, onPath: t.onPath, sessionId: sid })) },
  });
  out.push({ query: "MATCH (t:Term {origin: 'session'}), (s:Source) CREATE (t)-[:MENTIONED_IN]->(s)", params: {} });
  for (const type of RELATION_TYPES) {
    const rows = record.relations.filter((r) => r.type === type).map((r) => ({ from: r.from, to: r.to, origin: r.origin, evidence: r.evidence, sessionId: sid }));
    if (rows.length === 0) continue;
    out.push({
      query: `UNWIND $rows AS row MATCH (a:Term {id: row.from}), (b:Term {id: row.to}) CREATE (a)-[:${REL_NAME[type]} {origin: row.origin, evidence: row.evidence, sessionId: row.sessionId}]->(b)`,
      params: { rows },
    });
  }
  const steps = (record.path?.steps ?? []).map((s, i) => ({ from: s.from, to: s.to, step: i + 1, sessionId: sid }));
  if (steps.length) {
    out.push({
      query: `UNWIND $rows AS row MATCH (a:Term {id: row.from}), (b:Term {id: row.to}) CREATE (a)-[:${REL_NAME.LEADS_TO} {step: row.step, sessionId: row.sessionId}]->(b)`,
      params: { rows: steps },
    });
  }
  return out;
}
