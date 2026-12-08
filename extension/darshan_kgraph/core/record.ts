import { MAX_DETAIL_CHARS, MAX_DETAILS_PER_TOPIC, MAX_RELATIONS, MAX_TOPICS, MAX_WHY_CHARS } from "./limits.ts";
import { wellFormed } from "./text.ts";
import { isRootAddress } from "./root.ts";
import { RELATION_TYPES, TOPIC_STATUSES, type OntologyRecord, type Origin, type Relation, type Topic } from "./types.ts";

export type ValidationResult = { ok: true; record: OntologyRecord } | { ok: false; reason: string };

const MAX_TEXT = 2000;

function deepWellFormed(x: unknown, depth = 0): unknown {
  if (typeof x === "string") return wellFormed(x);
  if (depth > 6 || typeof x !== "object" || x === null) return x;
  if (Array.isArray(x)) return x.map((v) => deepWellFormed(v, depth + 1));
  return Object.fromEntries(Object.entries(x as Record<string, unknown>).map(([k, v]) => [k, deepWellFormed(v, depth + 1)]));
}

export function relationId(from: string, type: string, to: string): string {
  return `${from}|${type}|${to}`;
}

export function emptyRecord(sessionId: string, now: number, rootAddress = ""): OntologyRecord {
  return { version: 1, sessionId, ...(rootAddress ? { rootAddress } : {}), topics: [], relations: [], createdAt: now, updatedAt: now };
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string" && x.length <= MAX_TEXT;
const isOrigin = (x: unknown): x is Origin => x === "session" || x === "general";
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Checks a value of unknown origin (storage, import) and returns a clean copy or the reason it failed. */
export function validateRecord(raw: unknown): ValidationResult {
  // Every string is made well-formed first, the same way everywhere, so ids and the references to them stay equal.
  const input = deepWellFormed(raw);
  const fail = (reason: string): ValidationResult => ({ ok: false, reason });
  if (!isObj(input)) return fail("The record is not an object.");
  if (input.version !== 1) return fail("Unsupported record version (expected 1).");
  if (!isText(input.sessionId) || !input.sessionId) return fail("The record has no session id.");
  if (!isTime(input.createdAt) || !isTime(input.updatedAt)) return fail("The record has no valid times.");
  if (input.rootAddress !== undefined && !isRootAddress(input.rootAddress)) return fail("The record has an invalid root address.");
  const rootAddress = typeof input.rootAddress === "string" ? input.rootAddress : "";
  if (!Array.isArray(input.topics)) return fail("The record has no topics list.");
  if (!Array.isArray(input.relations)) return fail("The record has no relations list.");
  if (input.topics.length > MAX_TOPICS) return fail(`The record has more than ${MAX_TOPICS} topics.`);
  if (input.relations.length > MAX_RELATIONS) return fail(`The record has more than ${MAX_RELATIONS} relations.`);

  const topics: Topic[] = [];
  const ids = new Set<string>();
  for (const [i, raw] of input.topics.entries()) {
    if (!isObj(raw)) return fail(`Topic ${i + 1} is not an object.`);
    if (!isText(raw.id) || !raw.id) return fail(`Topic ${i + 1} has no id.`);
    if (!isText(raw.label) || !raw.label) return fail(`Topic ${raw.id} has no label.`);
    if (!isText(raw.definition)) return fail(`Topic ${raw.id} has an invalid definition.`);
    if (!isOrigin(raw.origin)) return fail(`Topic ${raw.id} has an invalid origin.`);
    if (ids.has(raw.id)) return fail(`Duplicate topic id ${raw.id}.`);
    if (raw.status !== undefined && !(TOPIC_STATUSES as readonly unknown[]).includes(raw.status)) {
      return fail(`Topic ${raw.id} has an invalid status.`);
    }
    if (raw.onPath !== undefined && typeof raw.onPath !== "boolean") return fail(`Topic ${raw.id} has an invalid onPath flag.`);
    if (raw.why !== undefined && (typeof raw.why !== "string" || raw.why.length > MAX_WHY_CHARS)) return fail(`Topic ${raw.id} has an invalid "why" note.`);
    if (
      raw.details !== undefined &&
      (!Array.isArray(raw.details) || raw.details.length > MAX_DETAILS_PER_TOPIC || !raw.details.every((d) => typeof d === "string" && d.length <= MAX_DETAIL_CHARS))
    ) {
      return fail(`Topic ${raw.id} has invalid details.`);
    }
    ids.add(raw.id);
    topics.push({
      id: raw.id,
      label: raw.label,
      definition: raw.definition,
      origin: raw.origin,
      ...(raw.status !== undefined ? { status: raw.status as Topic["status"] } : {}),
      ...(raw.onPath !== undefined ? { onPath: raw.onPath } : {}),
      ...(typeof raw.why === "string" && raw.why ? { why: raw.why } : {}),
      ...(Array.isArray(raw.details) && raw.details.length ? { details: [...(raw.details as string[])] } : {}),
    });
  }

  const relations: Relation[] = [];
  const relIds = new Set<string>();
  for (const [i, raw] of input.relations.entries()) {
    if (!isObj(raw)) return fail(`Relation ${i + 1} is not an object.`);
    if (!isText(raw.from) || !ids.has(raw.from) || !isText(raw.to) || !ids.has(raw.to)) {
      return fail(`Relation ${i + 1} points at a topic that is not in the record.`);
    }
    if (!(RELATION_TYPES as readonly unknown[]).includes(raw.type)) return fail(`Relation ${i + 1} has an invalid type.`);
    if (!isOrigin(raw.origin)) return fail(`Relation ${i + 1} has an invalid origin.`);
    if (!isText(raw.evidence)) return fail(`Relation ${i + 1} has invalid evidence.`);
    const type = raw.type as Relation["type"];
    const id = relationId(raw.from, type, raw.to);
    if (relIds.has(id)) return fail(`Duplicate relation ${id}.`);
    relIds.add(id);
    relations.push({ id, from: raw.from, to: raw.to, type, origin: raw.origin, evidence: raw.evidence });
  }

  let mainTopic: string | undefined;
  if (input.mainTopic !== undefined) {
    if (!isText(input.mainTopic) || !ids.has(input.mainTopic)) return fail("The main topic is not in the record.");
    mainTopic = input.mainTopic;
  }

  let path: OntologyRecord["path"];
  if (input.path !== undefined) {
    const p = input.path;
    if (!isObj(p) || !Array.isArray(p.steps) || !isTime(p.generatedAt) || typeof p.readsChat !== "boolean") {
      return fail("The learning path block is invalid.");
    }
    const steps: { from: string; to: string }[] = [];
    for (const [i, s] of p.steps.entries()) {
      if (!isObj(s) || !isText(s.from) || !ids.has(s.from) || !isText(s.to) || !ids.has(s.to)) {
        return fail(`Learning path step ${i + 1} points at a topic that is not in the record.`);
      }
      steps.push({ from: s.from, to: s.to });
    }
    path = { steps, generatedAt: p.generatedAt, readsChat: p.readsChat };
  }

  return {
    ok: true,
    record: {
      version: 1,
      sessionId: input.sessionId,
      ...(rootAddress ? { rootAddress } : {}),
      ...(mainTopic !== undefined ? { mainTopic } : {}),
      topics,
      relations,
      ...(path ? { path } : {}),
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    },
  };
}

/**
 * Merges `incoming` into `base`. Nothing is removed: topics and relations are added, and an existing
 * one is modified (new text wins when it is not empty, a session topic stays a session topic).
 * Status and path data of `base` are kept unless `incoming` sets them.
 */
export function mergeRecords(base: OntologyRecord, incoming: OntologyRecord): OntologyRecord {
  const topics = new Map(base.topics.map((t) => [t.id, { ...t }]));
  for (const t of incoming.topics) {
    const old = topics.get(t.id);
    if (!old) {
      topics.set(t.id, { ...t });
      continue;
    }
    topics.set(t.id, {
      ...old,
      label: t.label || old.label,
      definition: t.definition || old.definition,
      origin: old.origin === "session" || t.origin === "session" ? "session" : "general",
      ...(t.status !== undefined ? { status: t.status } : {}),
      ...(t.onPath !== undefined ? { onPath: t.onPath } : {}),
      ...(t.why ? { why: t.why } : {}),
      // New details replace old ones; an empty list never erases them.
      ...(t.details && t.details.length ? { details: [...t.details] } : {}),
    });
  }
  const relations = new Map(base.relations.map((r) => [r.id, { ...r }]));
  for (const r of incoming.relations) {
    const old = relations.get(r.id);
    relations.set(r.id, old ? { ...old, evidence: r.evidence || old.evidence, origin: old.origin === "session" ? "session" : r.origin } : { ...r });
  }
  const path = incoming.path ?? base.path;
  const mainTopic = incoming.mainTopic ?? base.mainTopic;
  return {
    version: 1,
    sessionId: base.sessionId,
    // The record belongs to the base session, so it keeps the base's root address.
    ...(base.rootAddress ? { rootAddress: base.rootAddress } : {}),
    ...(mainTopic !== undefined ? { mainTopic } : {}),
    topics: [...topics.values()],
    relations: [...relations.values()],
    ...(path ? { path } : {}),
    createdAt: Math.min(base.createdAt, incoming.createdAt),
    updatedAt: Math.max(base.updatedAt, incoming.updatedAt),
  };
}
