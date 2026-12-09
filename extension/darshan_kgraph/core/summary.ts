import { topicPriorities } from "./centrality.ts";
import type { OntologyRecord, Topic } from "./types.ts";

const MAX_RELATIONS_SHOWN = 12;

/** Unknown unknowns, the ones joined to the highest-scoring covered topics first; equal priority keeps the record order. */
function unknownUnknowns(record: OntologyRecord): Topic[] {
  const priority = topicPriorities(record);
  return record.topics
    .filter((t) => t.status === "unknown_unknown")
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (priority.get(b.t.id) ?? 0) - (priority.get(a.t.id) ?? 0) || a.i - b.i)
    .map((x) => x.t);
}

export const NO_ONTOLOGY_TEXT = "There is no ontology for this session.";

/** Plain-text summary of a saved ontology. Deterministic, and built only from the record. */
export function summarizeOntology(record: OntologyRecord | null): string {
  if (!record || record.topics.length === 0) return NO_ONTOLOGY_TEXT;
  const byId = new Map(record.topics.map((t) => [t.id, t]));
  const label = (id: string) => byId.get(id)?.label ?? id;
  const list = (items: Topic[]) => (items.length ? items.map((t) => t.label).join(", ") : "none");
  const session = record.topics.filter((t) => t.origin === "session");

  const lines = [
    `Main topic: ${record.mainTopic ? label(record.mainTopic) : "not set"}`,
    `Discussed topics: ${list(session)}`,
    `Covered: ${list(record.topics.filter((t) => t.status === "covered"))}`,
    `Missed prior: ${list(record.topics.filter((t) => t.status === "missed_prior"))}`,
    `Cover next: ${list(record.topics.filter((t) => t.status === "cover_next"))}`,
    `Unknown unknowns: ${list(unknownUnknowns(record))}`,
    `General knowledge topics: ${list(record.topics.filter((t) => t.origin === "general"))}`,
  ];
  const steps = record.path?.steps ?? [];
  if (steps.length) lines.push(`Learning path: ${steps.map((s) => `${label(s.from)} -> ${label(s.to)}`).join("; ")}`);

  const ranked = [...record.relations].sort((a, b) => Number(b.origin === "session") - Number(a.origin === "session"));
  const shown = ranked.slice(0, MAX_RELATIONS_SHOWN).map((r) => `${label(r.from)} ${r.type} ${label(r.to)}`);
  lines.push(`Key relations: ${shown.length ? shown.join("; ") : "none"}`);
  return lines.join("\n");
}

export interface OntologySummaryData {
  mainTopic: string | null;
  discussedTopics: string[];
  covered: string[];
  missedPrior: string[];
  coverNext: string[];
  unknownUnknowns: string[];
  generalKnowledge: string[];
  learningPath: { from: string; to: string }[];
  keyRelations: { from: string; type: string; to: string }[];
}

/** The summary as data, for TOON. Same content as summarizeOntology. */
export function summaryData(record: OntologyRecord): OntologySummaryData {
  const byId = new Map(record.topics.map((t) => [t.id, t]));
  const label = (id: string) => byId.get(id)?.label ?? id;
  const labels = (items: Topic[]) => items.map((t) => t.label);
  const ranked = [...record.relations].sort((a, b) => Number(b.origin === "session") - Number(a.origin === "session"));
  return {
    mainTopic: record.mainTopic ? label(record.mainTopic) : null,
    discussedTopics: labels(record.topics.filter((t) => t.origin === "session")),
    covered: labels(record.topics.filter((t) => t.status === "covered")),
    missedPrior: labels(record.topics.filter((t) => t.status === "missed_prior")),
    coverNext: labels(record.topics.filter((t) => t.status === "cover_next")),
    unknownUnknowns: labels(unknownUnknowns(record)),
    generalKnowledge: labels(record.topics.filter((t) => t.origin === "general")),
    learningPath: (record.path?.steps ?? []).map((s) => ({ from: label(s.from), to: label(s.to) })),
    keyRelations: ranked.slice(0, MAX_RELATIONS_SHOWN).map((r) => ({ from: label(r.from), type: r.type, to: label(r.to) })),
  };
}
