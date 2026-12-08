import { KgraphStepError } from "./errors.ts";
import { extractJson } from "./json.ts";
import { COHESION_CUTOFF, MAX_DEFINITION_CHARS, MAX_LABEL_CHARS, MAX_PATH_STEPS, MAX_TOPICS, MAX_UNKNOWN_UNKNOWNS, MAX_WHY_CHARS } from "./limits.ts";
import { buildTranscript } from "./ontology.ts";
import { validateRecord } from "./record.ts";
import type { KgraphRuntime } from "./runtime.ts";
import { clip, topicId } from "./text.ts";
import { encodeToon } from "./toon.ts";
import { orderPath } from "./order.ts";
import { TOPIC_STATUSES, type OntologyRecord, type PathStep, type SessionSources, type Topic, type TopicStatus } from "./types.ts";
import { UsageTracker, type StepUsage } from "./usage.ts";

export interface PathStepInput {
  /** The saved ontology. The learning path step needs one. */
  record: OntologyRecord;
  runtime: KgraphRuntime;
  prompts: { learningPath: string };
  signal: AbortSignal;
  /** Set both to let the step read the conversation too ("learning path also reads the chat"). */
  readChat?: boolean;
  sources?: SessionSources;
}

export type PathStepResult = {
  status: "ok";
  record: OntologyRecord;
  usage: StepUsage;
  /** Decision model calls of the cohesion gate (absent when no decision model is set up). */
  decisionUsage?: StepUsage;
  notes: string[];
};

const isAbortError = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** The answer of the cohesion gate keeps a candidate only when it is "cohesive" and confident enough. */
export function keepsCandidate(answer: { answer?: unknown; confidence?: unknown }): boolean {
  const said = String(answer.answer ?? "").trim().toLowerCase();
  const confidence = typeof answer.confidence === "number" ? answer.confidence : undefined;
  return said === "cohesive" && (confidence === undefined || confidence >= COHESION_CUTOFF);
}

/**
 * Asks the decision model, when there is one, whether each proposed unknown unknown is cohesive with the
 * session's main topic and the covered topic it is linked to. Rejected candidates leave the proposal (their
 * steps then fall away in applyPathProposal). Without a decision model, or when it fails, the proposal is kept.
 */
export async function cohesionGate(
  raw: unknown,
  record: OntologyRecord,
  runtime: Pick<KgraphRuntime, "decide">,
  signal: AbortSignal,
): Promise<{ raw: unknown; usage?: StepUsage; notes: string[] }> {
  const obj = asObj(raw);
  const candidates = asList(obj.newTopics).filter((t) => statusOf(asObj(t).status) === "unknown_unknown");
  if (!runtime.decide || candidates.length === 0) return { raw, notes: [] };
  const usage = new UsageTracker();
  const notes: string[] = [];
  const labelOf = new Map(record.topics.map((t) => [t.id, t.label]));
  const main = record.mainTopic ? labelOf.get(record.mainTopic) ?? record.mainTopic : "the session's main topic";
  const rejected = new Set<string>();
  for (const c of candidates.slice(0, MAX_UNKNOWN_UNKNOWNS)) {
    const t = asObj(c);
    const id = topicId(str(t.label));
    const step = asList(obj.steps).map(asObj).find((s) => topicId(str(s.from)) === id || topicId(str(s.to)) === id);
    const linkedId = step ? (topicId(str(step.from)) === id ? topicId(str(step.to)) : topicId(str(step.from))) : "";
    const linked = labelOf.get(linkedId) ?? "no covered topic";
    signal.throwIfAborted();
    try {
      const reply = await runtime.decide(
        {
          prompt:
            `A learning path for a session about "${main}" proposes "${str(t.label)}" as an unknown unknown linked to the covered topic "${linked}". ` +
            `Reason given: ${clip(str(t.why), MAX_WHY_CHARS) || "none"}. Is it cohesive with the main topic and that covered topic, or tangential?`,
          options: ["cohesive", "tangential"],
        },
        signal,
      );
      usage.add(reply.usage);
      if (!keepsCandidate(reply.answer)) rejected.add(id);
    } catch (error) {
      if (signal.aborted || isAbortError(error)) throw error;
      notes.push(`The cohesion check for "${str(t.label)}" failed (${error instanceof Error ? error.message : "decision model error"}), so it was kept as proposed.`);
    }
  }
  if (rejected.size) notes.push(`${rejected.size} unknown unknown(s) were dropped by the decision model as tangential.`);
  const keep = (x: unknown) => !rejected.has(topicId(str(asObj(x).label)));
  const keepStep = (x: unknown) => !rejected.has(topicId(str(asObj(x).from))) && !rejected.has(topicId(str(asObj(x).to)));
  return { raw: { ...obj, newTopics: asList(obj.newTopics).filter(keep), steps: asList(obj.steps).filter(keepStep) }, usage: usage.snapshot(), notes };
}

const str = (x: unknown): string => (typeof x === "string" ? x : "");
const asList = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const asObj = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {});

function statusOf(x: unknown): TopicStatus | null {
  const s = str(x).trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (TOPIC_STATUSES as readonly string[]).includes(s) ? (s as TopicStatus) : null;
}

export function fillPathPrompt(template: string): string {
  return template.replaceAll("{{MAX_STEPS}}", String(MAX_PATH_STEPS)).replaceAll("{{MAX_UNKNOWN_UNKNOWNS}}", String(MAX_UNKNOWN_UNKNOWNS));
}

/** The ontology handed to the model, in TOON. */
export function describeOntology(record: OntologyRecord): string {
  const byId = new Map(record.topics.map((t) => [t.id, t]));
  return encodeToon({
    topics: record.topics.map((t) => ({ label: t.label, origin: t.origin, status: t.status ?? null, definition: t.definition })),
    relations: record.relations.map((r) => ({ from: byId.get(r.from)?.label ?? r.from, type: r.type, to: byId.get(r.to)?.label ?? r.to })),
  });
}

/** Orders steps so that every prerequisite comes before what depends on it. Returns null when there is a cycle. */
function orderSteps(steps: PathStep[], statusOf?: (id: string) => TopicStatus | undefined): PathStep[] | null {
  return orderPath(steps, statusOf)?.steps ?? null;
}

/** Code checks what the model proposed for the path. Returns the updated record and notes. */
export function applyPathProposal(raw: unknown, record: OntologyRecord, now: number, readsChat: boolean): { record: OntologyRecord; notes: string[] } {
  const notes: string[] = [];
  const obj = asObj(raw);
  const topics = new Map<string, Topic>(record.topics.map((t) => [t.id, { ...t }]));

  // New topics the path adds. They are general topics and need a status that points forward or back.
  // An "unknown_unknown" is always new (a topic of the ontology was already in view), needs a one-sentence
  // "why", and at most MAX_UNKNOWN_UNKNOWNS are kept per run.
  let room = Math.max(0, MAX_TOPICS - record.topics.length);
  const added = new Map<string, Topic>();
  let skippedForRoom = 0;
  let unknowns = 0;
  let droppedUnknowns = 0;
  for (const item of asList(obj.newTopics)) {
    const t = asObj(item);
    const label = clip(str(t.label), MAX_LABEL_CHARS);
    const id = topicId(label);
    const status = statusOf(t.status);
    if (!id || topics.has(id) || added.has(id) || (status !== "missed_prior" && status !== "cover_next" && status !== "unknown_unknown")) {
      if (status === "unknown_unknown") droppedUnknowns += 1;
      continue;
    }
    const why = status === "unknown_unknown" ? clip(str(t.why), MAX_WHY_CHARS) : "";
    if (status === "unknown_unknown" && (!why || unknowns >= MAX_UNKNOWN_UNKNOWNS)) {
      droppedUnknowns += 1;
      continue;
    }
    if (room <= 0) {
      skippedForRoom += 1;
      continue;
    }
    room -= 1;
    if (status === "unknown_unknown") unknowns += 1;
    added.set(id, { id, label, definition: clip(str(t.definition), MAX_DEFINITION_CHARS), origin: "general", status, onPath: true, ...(why ? { why } : {}) });
  }
  if (skippedForRoom) notes.push(`${skippedForRoom} new topic(s) were not added because a session holds at most ${MAX_TOPICS} topics.`);
  for (const [id, t] of added) topics.set(id, t);

  // Statuses. "Covered" is only for topics the conversation discussed.
  let droppedStatus = 0;
  for (const item of asList(obj.statuses)) {
    const s = asObj(item);
    const t = topics.get(topicId(str(s.topic)));
    const status = statusOf(s.status);
    // "unknown_unknown" comes only from newTopics; a topic already in the ontology was already in view.
    if (!t || !status || (status === "covered" && t.origin !== "session") || (status === "unknown_unknown" && !added.has(t.id)) || (added.has(t.id) && t.status === "unknown_unknown")) {
      droppedStatus += 1;
      continue;
    }
    t.status = status;
  }
  if (droppedStatus) notes.push(`${droppedStatus} status proposal(s) were dropped (unknown topic, or "covered" on a topic the conversation did not discuss).`);

  // Steps. Both ends need a status, there is no self-step, no duplicate and no loop.
  const steps: PathStep[] = [...(record.path?.steps ?? [])];
  const have = new Set(steps.map((s) => `${s.from}>${s.to}`));
  let droppedSteps = 0;
  for (const item of asList(obj.steps)) {
    const s = asObj(item);
    const from = topicId(str(s.from));
    const to = topicId(str(s.to));
    const key = `${from}>${to}`;
    if (have.has(key)) continue;
    // An unknown unknown is joined only to a covered topic that was already in the ontology.
    const uuEnd = [from, to].find((x) => topics.get(x)?.status === "unknown_unknown");
    const other = uuEnd === from ? to : from;
    const badUnknown = uuEnd !== undefined && (added.has(other) || !record.topics.some((x) => x.id === other) || topics.get(other)?.status !== "covered");
    if (!from || !to || from === to || badUnknown || !topics.get(from)?.status || !topics.get(to)?.status || steps.length >= MAX_PATH_STEPS || !orderSteps([...steps, { from, to }])) {
      droppedSteps += 1;
      continue;
    }
    have.add(key);
    steps.push({ from, to });
  }
  if (droppedSteps) notes.push(`${droppedSteps} step(s) were dropped (unknown or unranked topic, repeat, or a loop).`);

  // A new topic stays only when a step uses it.
  const inSteps = new Set(steps.flatMap((s) => [s.from, s.to]));
  for (const [id, t] of added) {
    if (inSteps.has(id)) continue;
    topics.delete(id);
    if (t.status === "unknown_unknown") droppedUnknowns += 1;
  }
  if (droppedUnknowns) notes.push(`${droppedUnknowns} unknown unknown(s) were dropped (no "why", over the limit of ${MAX_UNKNOWN_UNKNOWNS}, already in the ontology, or not joined to a covered topic).`);

  const ordered = orderSteps(steps, (id) => topics.get(id)?.status) ?? steps;
  const next: OntologyRecord = {
    ...record,
    topics: [...topics.values()],
    path: { steps: ordered, generatedAt: now, readsChat },
    updatedAt: Math.max(record.updatedAt, now),
  };
  return { record: next, notes };
}

export async function runPathStep({ record, runtime, prompts, signal, readChat = false, sources }: PathStepInput): Promise<PathStepResult> {
  if (!record.topics.some((t) => t.origin === "session")) {
    throw new KgraphStepError("There is no ontology for this session yet. Analyze the session first.");
  }
  signal.throwIfAborted();
  const notes: string[] = [];
  let prompt = `Ontology (TOON):\n${describeOntology(record)}`;
  if (readChat && sources) {
    const transcript = buildTranscript(sources);
    if (transcript.truncated) notes.push("The conversation was cut to its newest part for the learning path.");
    if (transcript.text) prompt += `\n\nConversation:\n<<<\n${transcript.text}\n>>>`;
  }

  const usage = new UsageTracker();
  const result = await runtime.generate({ system: fillPathPrompt(prompts.learningPath), prompt, signal });
  usage.add(result.usage);
  signal.throwIfAborted();

  const gate = await cohesionGate(extractJson(result.text), record, runtime, signal);
  notes.push(...gate.notes);
  signal.throwIfAborted();
  const { record: next, notes: more } = applyPathProposal(gate.raw, record, runtime.now(), Boolean(readChat && sources));
  notes.push(...more);
  const stepsAdded = (next.path?.steps.length ?? 0) > (record.path?.steps.length ?? 0);
  const statusChanged = next.topics.some((t, i) => t.status !== record.topics[i]?.status) || next.topics.length !== record.topics.length;
  if (!stepsAdded && !statusChanged) throw new KgraphStepError("The language model proposed no usable learning path.");
  const checked = validateRecord(next);
  if (!checked.ok) throw new KgraphStepError(`The learning path is not valid: ${checked.reason}`);
  return { status: "ok", record: checked.record, usage: usage.snapshot(), ...(gate.usage ? { decisionUsage: gate.usage } : {}), notes };
}
