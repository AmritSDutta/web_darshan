import { KgraphStepError } from "./errors.ts";
import { extractJson } from "./json.ts";
import { MAX_ANNOTATE_TOPICS, MAX_DETAIL_CHARS, MAX_DETAILS_PER_TOPIC } from "./limits.ts";
import { validateRecord } from "./record.ts";
import type { KgraphRuntime } from "./runtime.ts";
import { clip, fold, topicId } from "./text.ts";
import { encodeToon } from "./toon.ts";
import type { OntologyRecord } from "./types.ts";
import { UsageTracker, type StepUsage } from "./usage.ts";

export interface AnnotateInput {
  record: OntologyRecord;
  /** Topics to annotate; empty means every topic (up to the per-call limit). */
  topicIds: string[];
  runtime: KgraphRuntime;
  prompts: { annotate: string };
  signal: AbortSignal;
}

export interface AnnotateResult {
  record: OntologyRecord;
  usage: StepUsage;
  notes: string[];
  annotated: number;
}

export function fillAnnotatePrompt(template: string): string {
  return template.replaceAll("{{MAX_DETAILS}}", String(MAX_DETAILS_PER_TOPIC));
}

const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** Code checks the proposed details: known topic, at most three, one clipped sentence each, no repeats of the definition. */
export function applyAnnotations(raw: unknown, record: OntologyRecord, allowed: Set<string>, now: number): { record: OntologyRecord; notes: string[]; annotated: number } {
  const obj = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const byId = new Map(record.topics.map((t) => [t.id, { ...t }]));
  let annotated = 0;
  let dropped = 0;
  for (const item of Array.isArray(obj.annotations) ? obj.annotations : []) {
    const a = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    const t = byId.get(topicId(str(a.topic)));
    if (!t || !allowed.has(t.id)) {
      dropped += 1;
      continue;
    }
    const seen = new Set([fold(t.definition)]);
    const details: string[] = [];
    for (const d of Array.isArray(a.details) ? a.details : []) {
      const text = clip(str(d), MAX_DETAIL_CHARS);
      const key = fold(text);
      if (!text || seen.has(key)) continue;
      seen.add(key);
      details.push(text);
      if (details.length === MAX_DETAILS_PER_TOPIC) break;
    }
    if (details.length === 0) continue;
    t.details = details;
    annotated += 1;
  }
  const notes = dropped ? [`${dropped} annotation(s) were dropped because their topic is not in the selection.`] : [];
  return { record: { ...record, topics: record.topics.map((t) => byId.get(t.id)!), updatedAt: Math.max(record.updatedAt, now) }, notes, annotated };
}

export async function runAnnotateStep({ record, topicIds, runtime, prompts, signal }: AnnotateInput): Promise<AnnotateResult> {
  if (record.topics.length === 0) throw new KgraphStepError("There is no ontology for this session yet. Analyze the session first.");
  const wanted = topicIds.length ? record.topics.filter((t) => topicIds.includes(t.id)) : record.topics;
  if (wanted.length === 0) throw new KgraphStepError("Select at least one topic to annotate.");
  const chosen = wanted.slice(0, MAX_ANNOTATE_TOPICS);
  const notes: string[] = [];
  if (wanted.length > chosen.length) notes.push(`Only the first ${MAX_ANNOTATE_TOPICS} topics were annotated.`);
  signal.throwIfAborted();

  const prompt = `Topics (TOON):\n${encodeToon({ topics: chosen.map((t) => ({ label: t.label, origin: t.origin, definition: t.definition })) })}`;
  const usage = new UsageTracker();
  const result = await runtime.generate({ system: fillAnnotatePrompt(prompts.annotate), prompt, signal });
  usage.add(result.usage);
  signal.throwIfAborted();

  const applied = applyAnnotations(extractJson(result.text), record, new Set(chosen.map((t) => t.id)), runtime.now());
  notes.push(...applied.notes);
  if (applied.annotated === 0) throw new KgraphStepError("The language model proposed no usable details.");
  const checked = validateRecord(applied.record);
  if (!checked.ok) throw new KgraphStepError(`The annotated ontology is not valid: ${checked.reason}`);
  return { record: checked.record, usage: usage.snapshot(), notes, annotated: applied.annotated };
}
