import { KgraphStepError } from "./errors.ts";
import { extractJson } from "./json.ts";
import { MAX_HINT_CHARS, MAX_LINKS_PER_TOPIC, MAX_QUESTION_CHARS, MAX_QUESTION_TOPICS, MAX_QUESTIONS_PER_TOPIC, MAX_RECENT_PER_TOPIC, MAX_SNIPPET_CHARS } from "./limits.ts";
import type { KgraphRuntime } from "./runtime.ts";
import { clip, fold, topicId } from "./text.ts";
import { encodeToon } from "./toon.ts";
import type { OntologyRecord, ReadingLink, StudyQuestion, StudySet } from "./types.ts";
import { UsageTracker, type StepUsage } from "./usage.ts";

export interface QuestionsInput {
  record: OntologyRecord;
  /** Selected topics (1 to MAX_QUESTION_TOPICS). */
  topicIds: string[];
  /** The study set saved for this session, if any. Questions for other topics are kept. */
  existing: StudySet | null;
  runtime: KgraphRuntime;
  prompts: { questions: string };
  signal: AbortSignal;
  /** Reading links (off by default). Needs runtime.search. */
  withLinks?: boolean;
}

export interface QuestionsResult {
  study: StudySet;
  usage: StepUsage;
  notes: string[];
}

export function fillQuestionsPrompt(template: string): string {
  return template.replaceAll("{{MAX_QUESTIONS}}", String(MAX_QUESTIONS_PER_TOPIC));
}

const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** Code checks the proposed questions: selected topic, non-empty, no repeats, at most three per topic. */
export function verifyQuestions(raw: unknown, record: OntologyRecord, selected: Set<string>): StudyQuestion[] {
  const obj = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const ids = new Set(record.topics.map((t) => t.id));
  const perTopic = new Map<string, number>();
  const seen = new Set<string>();
  const out: StudyQuestion[] = [];
  for (const item of Array.isArray(obj.questions) ? obj.questions : []) {
    const q = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    const id = topicId(str(q.topic));
    const question = clip(str(q.question), MAX_QUESTION_CHARS);
    if (!ids.has(id) || !selected.has(id) || !question) continue;
    const key = fold(question);
    if (seen.has(key) || (perTopic.get(id) ?? 0) >= MAX_QUESTIONS_PER_TOPIC) continue;
    seen.add(key);
    perTopic.set(id, (perTopic.get(id) ?? 0) + 1);
    const hint = clip(str(q.answerHint), MAX_HINT_CHARS);
    out.push({ topicId: id, question, ...(hint ? { answerHint: hint } : {}) });
  }
  return out;
}

/** Only https links with a title are kept, at most two per topic, no duplicates. */
export function verifyLinks(topicIdValue: string, hits: { title?: unknown; url?: unknown }[]): ReadingLink[] {
  const out: ReadingLink[] = [];
  const seen = new Set<string>();
  for (const h of hits) {
    const url = str(h.url).trim();
    const title = clip(str(h.title), 200) || url;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (parsed.protocol !== "https:" || seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    out.push({ topicId: topicIdValue, title, url: parsed.href });
    if (out.length === MAX_LINKS_PER_TOPIC) break;
  }
  return out;
}

export async function runQuestionsStep({ record, topicIds, existing, runtime, prompts, signal, withLinks = false }: QuestionsInput): Promise<QuestionsResult> {
  const chosen = record.topics.filter((t) => topicIds.includes(t.id));
  if (chosen.length === 0) throw new KgraphStepError("Select at least one topic for study questions.");
  if (chosen.length > MAX_QUESTION_TOPICS) throw new KgraphStepError(`Select at most ${MAX_QUESTION_TOPICS} topics for study questions.`);
  signal.throwIfAborted();

  const selected = new Set(chosen.map((t) => t.id));
  const byId = new Map(record.topics.map((t) => [t.id, t.label]));
  const related = record.relations
    .filter((r) => selected.has(r.from) || selected.has(r.to))
    .map((r) => ({ from: byId.get(r.from) ?? r.from, type: r.type, to: byId.get(r.to) ?? r.to }));
  // The web pages found for each topic come before the questions: they are the reading links, and they show the
  // model what is current for a topic.
  const notes: string[] = [];
  const links: ReadingLink[] = [];
  const recent: { topic: string; title: string; snippet: string }[] = [];
  if (withLinks) {
    if (!runtime.search) {
      notes.push("Reading links were not added because web search is off or not set up (Settings, Web search).");
    } else {
      for (const t of chosen) {
        signal.throwIfAborted();
        try {
          const hits = await runtime.search(`${t.label} explained`, signal);
          links.push(...verifyLinks(t.id, hits));
          for (const h of hits.slice(0, MAX_RECENT_PER_TOPIC)) {
            const title = clip(str(h.title), 200) || str(h.url);
            if (title) recent.push({ topic: t.label, title, snippet: clip(str(h.snippet), MAX_SNIPPET_CHARS) });
          }
        } catch (error) {
          if (signal.aborted) throw error;
          notes.push(`No reading links for "${t.label}": ${error instanceof Error ? error.message : "search failed"}.`);
        }
      }
    }
  }

  const prompt = `Selected topics (TOON):\n${encodeToon({
    topics: chosen.map((t) => ({ label: t.label, status: t.status ?? null, definition: t.definition })),
    related,
    ...(recent.length ? { recent } : {}),
  })}`;

  const usage = new UsageTracker();
  const result = await runtime.generate({ system: fillQuestionsPrompt(prompts.questions), prompt, signal });
  usage.add(result.usage);
  signal.throwIfAborted();
  const questions = verifyQuestions(extractJson(result.text), record, selected);
  if (questions.length === 0) throw new KgraphStepError("The language model proposed no usable study questions.");

  // Questions and links for the selected topics are replaced; those for other topics stay.
  const kept = (existing?.questions ?? []).filter((q) => !selected.has(q.topicId) && byId.has(q.topicId));
  const keptLinks = (existing?.links ?? []).filter((l) => (!withLinks || !selected.has(l.topicId)) && byId.has(l.topicId));
  const study: StudySet = { version: 1, sessionId: record.sessionId, generatedAt: runtime.now(), questions: [...kept, ...questions], links: [...keptLinks, ...links] };
  return { study, usage: usage.snapshot(), notes };
}

/** Checks a stored study set. Returns null when it is not valid. */
export function validateStudySet(x: unknown, sessionId: string): StudySet | null {
  if (typeof x !== "object" || x === null) return null;
  const s = x as Record<string, unknown>;
  if (s.version !== 1 || s.sessionId !== sessionId || typeof s.generatedAt !== "number" || !Array.isArray(s.questions) || !Array.isArray(s.links)) return null;
  const questions = s.questions.filter((q): q is StudyQuestion => typeof q === "object" && q !== null && typeof (q as StudyQuestion).topicId === "string" && typeof (q as StudyQuestion).question === "string");
  const links = s.links.filter((l): l is ReadingLink => {
    if (typeof l !== "object" || l === null) return false;
    const r = l as ReadingLink;
    return typeof r.topicId === "string" && typeof r.title === "string" && typeof r.url === "string" && r.url.startsWith("https://");
  });
  return { version: 1, sessionId, generatedAt: s.generatedAt, questions, links };
}
