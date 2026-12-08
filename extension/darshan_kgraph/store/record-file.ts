// Export and Import of one session's OntologyRecord as a JSON file. Pure functions: the options page does
// the file picking and the download. The file holds the record only, never keys or the conversation.
import { mergeRecords, validateRecord } from "../core/record.ts";
import type { OntologyRecord } from "../core/types.ts";

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

/** The record as JSON, rebuilt from validated fields only, so nothing else can travel in the file. */
export function recordToJson(record: OntologyRecord): string {
  const checked = validateRecord(record);
  if (!checked.ok) throw new Error(`The ontology cannot be exported: ${checked.reason}`);
  return `${JSON.stringify(checked.record, null, 2)}\n`;
}

export function exportFileName(title: string, now: Date = new Date()): string {
  const slug = title.toLowerCase().normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "session";
  const day = now.toISOString().slice(0, 10);
  return `darshan_kgraph_ontology_${slug}_${day}.json`;
}

export type ParseResult = { ok: true; record: OntologyRecord } | { ok: false; reason: string };

/** Checks a picked file. `bytes` is the file size, checked before the text is parsed. */
export function parseRecordFile(text: string, bytes: number): ParseResult {
  if (bytes > MAX_IMPORT_BYTES) return { ok: false, reason: `The file is larger than ${MAX_IMPORT_BYTES / (1024 * 1024)} MB.` };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: "The file is not valid JSON." };
  }
  const checked = validateRecord(data);
  return checked.ok ? { ok: true, record: checked.record } : { ok: false, reason: `The file is not a valid ontology record: ${checked.reason}` };
}

export type ImportPlan =
  | { ok: true; record: OntologyRecord; addedTopics: number; addedRelations: number; retargeted: boolean }
  | { ok: false; reason: string };

/**
 * The record to save after importing `incoming` into `targetSessionId`. The file's record is moved to the
 * target session and merged with what is saved there; nothing already saved is removed.
 */
export function planImport(incoming: OntologyRecord, targetSessionId: string, existing: OntologyRecord | null, targetRootAddress = ""): ImportPlan {
  // The same session means the same session id and root address; otherwise the record is moved to the target.
  const retargeted = incoming.sessionId !== targetSessionId || (incoming.rootAddress ?? "") !== targetRootAddress;
  const { rootAddress: _ignored, ...rest } = incoming;
  void _ignored;
  const moved: OntologyRecord = { ...rest, sessionId: targetSessionId, ...(targetRootAddress ? { rootAddress: targetRootAddress } : {}) };
  const merged = existing ? mergeRecords(existing, moved) : moved;
  const checked = validateRecord(merged);
  if (!checked.ok) return { ok: false, reason: `The merged ontology would not be valid: ${checked.reason}` };
  const oldTopics = new Set((existing?.topics ?? []).map((t) => t.id));
  const oldRelations = new Set((existing?.relations ?? []).map((r) => r.id));
  return {
    ok: true,
    record: checked.record,
    addedTopics: checked.record.topics.filter((t) => !oldTopics.has(t.id)).length,
    addedRelations: checked.record.relations.filter((r) => !oldRelations.has(r.id)).length,
    retargeted,
  };
}
