import { KgraphStepError } from "./errors.ts";
import { extractJson } from "./json.ts";
import { MAX_DEFINITION_CHARS, MAX_LABEL_CHARS, MAX_PATH_STEPS, MAX_TOPICS } from "./limits.ts";
import { buildTranscript } from "./ontology.ts";
import { validateRecord } from "./record.ts";
import type { KgraphRuntime } from "./runtime.ts";
import { clip, topicId } from "./text.ts";
import { encodeToon } from "./toon.ts";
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

export type PathStepResult = { status: "ok"; record: OntologyRecord; usage: StepUsage; notes: string[] };

const str = (x: unknown): string => (typeof x === "string" ? x : "");
const asList = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const asObj = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {});

function statusOf(x: unknown): TopicStatus | null {
  const s = str(x).trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (TOPIC_STATUSES as readonly string[]).includes(s) ? (s as TopicStatus) : null;
}

export function fillPathPrompt(template: string): string {
  return template.replaceAll("{{MAX_STEPS}}", String(MAX_PATH_STEPS));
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
function orderSteps(steps: PathStep[]): PathStep[] | null {
  const nodes: string[] = [];
  const seen = new Set<string>();
  for (const s of steps) for (const n of [s.from, s.to]) if (!seen.has(n)) (seen.add(n), nodes.push(n));
  const indeg = new Map(nodes.map((n) => [n, 0]));
  for (const s of steps) indeg.set(s.to, (indeg.get(s.to) ?? 0) + 1);
  const order: string[] = [];
  const ready = nodes.filter((n) => indeg.get(n) === 0);
  while (ready.length) {
    const n = ready.shift()!;
    order.push(n);
    for (const s of steps) {
      if (s.from !== n) continue;
      const d = (indeg.get(s.to) ?? 0) - 1;
      indeg.set(s.to, d);
      if (d === 0) ready.push(s.to);
    }
  }
  if (order.length !== nodes.length) return null;
  const pos = new Map(order.map((n, i) => [n, i]));
  return [...steps].sort((a, b) => pos.get(a.from)! - pos.get(b.from)! || pos.get(a.to)! - pos.get(b.to)!);
}

/** Code checks what the model proposed for the path. Returns the updated record and notes. */
export function applyPathProposal(raw: unknown, record: OntologyRecord, now: number, readsChat: boolean): { record: OntologyRecord; notes: string[] } {
  const notes: string[] = [];
  const obj = asObj(raw);
  const topics = new Map<string, Topic>(record.topics.map((t) => [t.id, { ...t }]));

  // New topics the path adds. They are general topics and need a status that points forward or back.
  let room = Math.max(0, MAX_TOPICS - record.topics.length);
  const added = new Map<string, Topic>();
  let skippedForRoom = 0;
  for (const item of asList(obj.newTopics)) {
    const t = asObj(item);
    const label = clip(str(t.label), MAX_LABEL_CHARS);
    const id = topicId(label);
    const status = statusOf(t.status);
    if (!id || topics.has(id) || added.has(id) || (status !== "missed_prior" && status !== "cover_next")) continue;
    if (room <= 0) {
      skippedForRoom += 1;
      continue;
    }
    room -= 1;
    added.set(id, { id, label, definition: clip(str(t.definition), MAX_DEFINITION_CHARS), origin: "general", status, onPath: true });
  }
  if (skippedForRoom) notes.push(`${skippedForRoom} new topic(s) were not added because a session holds at most ${MAX_TOPICS} topics.`);
  for (const [id, t] of added) topics.set(id, t);

  // Statuses. "Covered" is only for topics the conversation discussed.
  let droppedStatus = 0;
  for (const item of asList(obj.statuses)) {
    const s = asObj(item);
    const t = topics.get(topicId(str(s.topic)));
    const status = statusOf(s.status);
    if (!t || !status || (status === "covered" && t.origin !== "session")) {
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
    if (!from || !to || from === to || !topics.get(from)?.status || !topics.get(to)?.status || steps.length >= MAX_PATH_STEPS || !orderSteps([...steps, { from, to }])) {
      droppedSteps += 1;
      continue;
    }
    have.add(key);
    steps.push({ from, to });
  }
  if (droppedSteps) notes.push(`${droppedSteps} step(s) were dropped (unknown or unranked topic, repeat, or a loop).`);

  // A new topic stays only when a step uses it.
  const inSteps = new Set(steps.flatMap((s) => [s.from, s.to]));
  for (const id of added.keys()) if (!inSteps.has(id)) topics.delete(id);

  const ordered = orderSteps(steps) ?? steps;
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

  const parsed = extractJson(result.text);
  const { record: next, notes: more } = applyPathProposal(parsed, record, runtime.now(), Boolean(readChat && sources));
  notes.push(...more);
  const stepsAdded = (next.path?.steps.length ?? 0) > (record.path?.steps.length ?? 0);
  const statusChanged = next.topics.some((t, i) => t.status !== record.topics[i]?.status) || next.topics.length !== record.topics.length;
  if (!stepsAdded && !statusChanged) throw new KgraphStepError("The language model proposed no usable learning path.");
  const checked = validateRecord(next);
  if (!checked.ok) throw new KgraphStepError(`The learning path is not valid: ${checked.reason}`);
  return { status: "ok", record: checked.record, usage: usage.snapshot(), notes };
}
