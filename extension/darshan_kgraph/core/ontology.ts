import { KgraphStepError } from "./errors.ts";
import {
  MAX_DEFINITION_CHARS,
  MAX_EVIDENCE_CHARS,
  MAX_LABEL_CHARS,
  MAX_RELATIONS,
  MAX_TOPICS,
  MIN_SESSION_CHARS,
  ONTOLOGY_CHAR_BUDGET,
} from "./limits.ts";
import { emptyRecord, mergeRecords, relationId, validateRecord } from "./record.ts";
import type { KgraphRuntime } from "./runtime.ts";
import { clip, fold, topicId } from "./text.ts";
import { RELATION_TYPES, type OntologyRecord, type Origin, type Relation, type RelationType, type SessionSources, type Topic } from "./types.ts";
import { UsageTracker, type StepUsage } from "./usage.ts";

export const SHORT_SESSION_MESSAGE = "This session has too little text to build an ontology yet. Continue the conversation and try again.";

export interface OntologyStepInput {
  sources: SessionSources;
  /** The saved record of this session, or null for the first run. */
  existing: OntologyRecord | null;
  runtime: KgraphRuntime;
  /** Prompt texts, loaded by the host (Markdown files bundled as strings). */
  prompts: { ontology: string };
  signal: AbortSignal;
}

export type OntologyStepResult =
  | { status: "short"; message: string }
  | { status: "ok"; record: OntologyRecord; usage: StepUsage; notes: string[] };

/** The conversation as text, newest part kept when it is over the budget. */
export function buildTranscript(sources: SessionSources, budget = ONTOLOGY_CHAR_BUDGET): { text: string; chars: number; truncated: boolean } {
  const lines: string[] = [];
  let chars = 0;
  for (const m of sources.messages) {
    const text = m.text.trim();
    if (!text) continue;
    chars += text.length;
    lines.push(`${m.sender === "user" ? "User" : "Assistant"}: ${text}`);
  }
  const full = lines.join("\n\n");
  if (full.length <= budget) return { text: full, chars, truncated: false };
  let cut = full.slice(full.length - budget);
  const nl = cut.indexOf("\n");
  if (nl >= 0 && nl < 200) cut = cut.slice(nl + 1);
  return { text: cut.trim(), chars, truncated: true };
}

export function fillPrompt(template: string): string {
  return template
    .replaceAll("{{MAX_TOPICS}}", String(MAX_TOPICS))
    .replaceAll("{{MAX_RELATIONS}}", String(MAX_RELATIONS))
    .replaceAll("{{RELATION_TYPES}}", RELATION_TYPES.join(", "));
}

function extractJson(text: string): unknown {
  const stripped = text.replace(/```(?:json)?/gi, "");
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start < 0 || end <= start) throw new KgraphStepError("The language model did not return a JSON object.");
  try {
    return JSON.parse(stripped.slice(start, end + 1));
  } catch {
    throw new KgraphStepError("The language model returned JSON that could not be read.");
  }
}

const str = (x: unknown): string => (typeof x === "string" ? x : "");
const originOf = (x: unknown): Origin | null => (x === "session" || x === "general" ? x : null);

function relationTypeOf(x: unknown): RelationType | null {
  const t = str(x).trim().toUpperCase().replace(/[\s-]+/g, "_");
  return (RELATION_TYPES as readonly string[]).includes(t) ? (t as RelationType) : null;
}

/** Code checks what the model proposed. Returns only what passes, plus notes about what was dropped. */
export function verifyProposal(
  raw: unknown,
  sessionText: string,
  existing: OntologyRecord | null,
): { topics: Topic[]; relations: Relation[]; mainTopic?: string; notes: string[] } {
  const notes: string[] = [];
  const obj = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const haystack = ` ${fold(sessionText)} `;
  const known = new Map<string, Origin>((existing?.topics ?? []).map((t) => [t.id, t.origin]));

  // 1. Topics. Session topics must occur in the session text.
  const proposed = new Map<string, Topic>();
  let droppedUnverified = 0;
  for (const item of Array.isArray(obj.topics) ? obj.topics : []) {
    const t = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    const label = clip(str(t.label), MAX_LABEL_CHARS);
    const id = topicId(label);
    const origin = originOf(t.origin);
    if (!id || !origin) continue;
    if (origin === "session" && !haystack.includes(` ${fold(label)} `)) {
      droppedUnverified += 1;
      continue;
    }
    const prior = proposed.get(id);
    if (prior && (prior.origin === "session" || origin === "general")) continue;
    proposed.set(id, { id, label, definition: clip(str(t.definition), MAX_DEFINITION_CHARS), origin });
  }
  if (droppedUnverified) notes.push(`${droppedUnverified} proposed session topic(s) were dropped because they do not occur in the conversation.`);

  // 2. Relations between topics we know about (proposed or already saved).
  const originOfId = (id: string): Origin | undefined => proposed.get(id)?.origin ?? known.get(id);
  const candidates: Relation[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(obj.relations) ? obj.relations : []) {
    const r = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    const from = topicId(str(r.from));
    const to = topicId(str(r.to));
    const type = relationTypeOf(r.type);
    const origin = originOf(r.origin);
    const evidence = clip(str(r.evidence), MAX_EVIDENCE_CHARS);
    if (!type || !origin || !evidence || !from || !to || from === to) continue;
    const fromOrigin = originOfId(from);
    const toOrigin = originOfId(to);
    if (!fromOrigin || !toOrigin) continue;
    const id = relationId(from, type, to);
    if (seen.has(id)) continue;
    seen.add(id);
    // A relation is a session relation only when both ends are session topics.
    const finalOrigin: Origin = origin === "session" && fromOrigin === "session" && toOrigin === "session" ? "session" : "general";
    candidates.push({ id, from, to, type, origin: finalOrigin, evidence });
  }

  // 3. General topics stay only when a relation joins them to a session topic.
  const keep = new Set<string>();
  const sessionIds = [...proposed.values()].filter((t) => t.origin === "session").map((t) => t.id);
  for (const id of sessionIds) keep.add(id);
  const isSession = (id: string) => (proposed.get(id) ?? { origin: known.get(id) }).origin === "session";
  for (const t of proposed.values()) {
    if (t.origin !== "general") continue;
    const linked = candidates.some((r) => (r.from === t.id && isSession(r.to)) || (r.to === t.id && isSession(r.from)));
    if (linked) keep.add(t.id);
  }

  // 4. Limits. Existing topics are never removed, so only new ones use up room.
  let topicRoom = Math.max(0, MAX_TOPICS - (existing?.topics.length ?? 0));
  const topics: Topic[] = [];
  const ordered = [...proposed.values()].filter((t) => keep.has(t.id)).sort((a, b) => Number(b.origin === "session") - Number(a.origin === "session"));
  let droppedForLimit = 0;
  for (const t of ordered) {
    if (known.has(t.id)) {
      topics.push(t);
    } else if (topicRoom > 0) {
      topics.push(t);
      topicRoom -= 1;
    } else {
      droppedForLimit += 1;
    }
  }
  if (droppedForLimit) notes.push(`${droppedForLimit} topic(s) were not added because a session holds at most ${MAX_TOPICS} topics.`);

  const available = new Set([...topics.map((t) => t.id), ...known.keys()]);
  let relationRoom = Math.max(0, MAX_RELATIONS - (existing?.relations.length ?? 0));
  const existingRel = new Set((existing?.relations ?? []).map((r) => r.id));
  const relations: Relation[] = [];
  let droppedRel = 0;
  for (const r of candidates.sort((a, b) => Number(b.origin === "session") - Number(a.origin === "session"))) {
    if (!available.has(r.from) || !available.has(r.to)) continue;
    if (existingRel.has(r.id)) relations.push(r);
    else if (relationRoom > 0) {
      relations.push(r);
      relationRoom -= 1;
    } else droppedRel += 1;
  }
  if (droppedRel) notes.push(`${droppedRel} relation(s) were not added because a session holds at most ${MAX_RELATIONS} relations.`);

  const mainId = topicId(str(obj.mainTopic));
  const mainOk = mainId && isSessionKept(mainId, topics, known);
  // A rebuild keeps the saved main topic unless the model names a verified one.
  const mainTopic = mainOk ? mainId : (existing?.mainTopic ?? topics.find((t) => t.origin === "session")?.id);
  return { topics, relations, ...(mainTopic ? { mainTopic } : {}), notes };
}

function isSessionKept(id: string, topics: Topic[], known: Map<string, Origin>): boolean {
  return topics.some((t) => t.id === id && t.origin === "session") || known.get(id) === "session";
}

export async function runOntologyStep({ sources, existing, runtime, prompts, signal }: OntologyStepInput): Promise<OntologyStepResult> {
  const transcript = buildTranscript(sources);
  if (transcript.chars < MIN_SESSION_CHARS) return { status: "short", message: SHORT_SESSION_MESSAGE };
  signal.throwIfAborted();

  const notes: string[] = [];
  if (transcript.truncated) notes.push(`The conversation is longer than ${ONTOLOGY_CHAR_BUDGET} characters; only the newest part was used.`);

  const knownList = (existing?.topics ?? []).map((t) => `- ${t.label}`).join("\n") || "(none yet)";
  const prompt = `Topics already known for this session:\n${knownList}\n\nConversation:\n<<<\n${transcript.text}\n>>>`;

  const usage = new UsageTracker();
  const result = await runtime.generate({ system: fillPrompt(prompts.ontology), prompt, signal });
  usage.add(result.usage);
  signal.throwIfAborted();

  const verified = verifyProposal(extractJson(result.text), transcript.text, existing);
  notes.push(...verified.notes);
  if (verified.topics.length === 0 && !existing?.topics.length) {
    throw new KgraphStepError("No topic proposed by the language model could be verified against the conversation.");
  }

  const now = runtime.now();
  const incoming: OntologyRecord = {
    ...emptyRecord(sources.sessionId, now),
    ...(verified.mainTopic ? { mainTopic: verified.mainTopic } : {}),
    topics: verified.topics,
    relations: verified.relations,
  };
  const base = existing ?? emptyRecord(sources.sessionId, now);
  const merged = mergeRecords(base, { ...incoming, createdAt: base.createdAt });
  const checked = validateRecord(merged);
  if (!checked.ok) throw new KgraphStepError(`The rebuilt ontology is not valid: ${checked.reason}`);
  return { status: "ok", record: checked.record, usage: usage.snapshot(), notes };
}
