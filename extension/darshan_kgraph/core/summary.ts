import type { OntologyRecord, Topic } from "./types.ts";

const MAX_RELATIONS_SHOWN = 12;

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
    `General knowledge topics: ${list(record.topics.filter((t) => t.origin === "general"))}`,
  ];
  const steps = record.path?.steps ?? [];
  if (steps.length) lines.push(`Learning path: ${steps.map((s) => `${label(s.from)} -> ${label(s.to)}`).join("; ")}`);

  const ranked = [...record.relations].sort((a, b) => Number(b.origin === "session") - Number(a.origin === "session"));
  const shown = ranked.slice(0, MAX_RELATIONS_SHOWN).map((r) => `${label(r.from)} ${r.type} ${label(r.to)}`);
  lines.push(`Key relations: ${shown.length ? shown.join("; ") : "none"}`);
  return lines.join("\n");
}
