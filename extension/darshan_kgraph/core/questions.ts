import { KgraphStepError } from "./errors.ts";
import { extractJson } from "./json.ts";
import { selectProbeTopics, topicMetrics } from "./centrality.ts";
import { MAX_HINT_CHARS, MAX_LINKS_PER_TOPIC, MAX_QUESTION_CHARS, MAX_QUESTION_TOPICS, MAX_QUESTIONS_PER_TOPIC } from "./limits.ts";
import type { KgraphRuntime } from "./runtime.ts";
import { clip, fold, topicId } from "./text.ts";
import { encodeToon } from "./toon.ts";
import type { OntologyRecord, ReadingLink, StudyQuestion, StudySet } from "./types.ts";
import { UsageTracker, type StepUsage } from "./usage.ts";

export interface QuestionsInput {
  record: OntologyRecord;
  /** Topics to write for (1 to MAX_QUESTION_TOPICS). Absent: the top share of topics by cProbeScore, and the whole study set is replaced. */
  topicIds?: string[];
  /** The study set saved for this session, if any. After a run on given topics, questions for other topics are kept. */
  existing: StudySet | null;
  runtime: KgraphRuntime;
  prompts: { questions: string };
  signal: AbortSignal;
  /** Reading links (off by default). Needs runtime.search. */
  withLinks?: boolean;
}

export interface QuestionsResult {
  study: StudySet;
  /** The topics questions were asked for. */
  topicIds: string[];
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

/**
 * The topics the model asked to search for reading links: chosen topics only, one search per topic, at most the
 * number of chosen topics. A query defaults to "<label> explained" and is clipped to 120 characters.
 */
export function searchRequests(raw: unknown, record: OntologyRecord, selected: Set<string>): { topicId: string; query: string }[] {
  const obj = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const labels = new Map(record.topics.map((t) => [t.id, t.label]));
  const out: { topicId: string; query: string }[] = [];
  for (const item of Array.isArray(obj.search) ? obj.search : []) {
    const r = (typeof item === "object" && item !== null ? item : { topic: item }) as Record<string, unknown>;
    const id = topicId(str(r.topic));
    if (!selected.has(id) || out.some((x) => x.topicId === id)) continue;
    const query = clip(str(r.query), 120) || `${labels.get(id) ?? id} explained`;
    out.push({ topicId: id, query });
    if (out.length >= selected.size) break;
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
  const metrics = new Map(topicMetrics(record).map((m) => [m.id, m]));
  const auto = topicIds === undefined;
  const chosen = auto ? selectProbeTopics(record).map((m) => record.topics.find((t) => t.id === m.id)!) : record.topics.filter((t) => topicIds.includes(t.id));
  if (chosen.length === 0) throw new KgraphStepError(auto ? "There are no topics to write study questions for." : "Select at least one topic for study questions.");
  if (chosen.length > MAX_QUESTION_TOPICS) throw new KgraphStepError(`Select at most ${MAX_QUESTION_TOPICS} topics for study questions.`);
  signal.throwIfAborted();

  const selected = new Set(chosen.map((t) => t.id));
  const byId = new Map(record.topics.map((t) => [t.id, t.label]));
  const related = record.relations
    .filter((r) => selected.has(r.from) || selected.has(r.to))
    .map((r) => ({ from: byId.get(r.from) ?? r.from, type: r.type, to: byId.get(r.to) ?? r.to }));
  // Questions first. The model gets no web page text; it decides which topics need reading, and only those
  // are searched afterwards, so a run that fails at the model step costs no search calls.
  const prompt = `Selected topics (TOON):\n${encodeToon({
    topics: chosen.map((t) => {
      const m = metrics.get(t.id)!;
      return { label: t.label, status: t.status ?? null, definition: t.definition, cDegree: m.cDegree, cCloseness: m.cCloseness, cBetweenness: m.cBetweenness, cProbeScore: m.cProbeScore };
    }),
    related,
  })}`;

  const usage = new UsageTracker();
  const result = await runtime.generate({ system: fillQuestionsPrompt(prompts.questions), prompt, signal });
  usage.add(result.usage);
  signal.throwIfAborted();
  const parsed = extractJson(result.text);
  const questions = verifyQuestions(parsed, record, selected);
  if (questions.length === 0) throw new KgraphStepError("The language model proposed no usable study questions.");

  const notes: string[] = [];
  const links: ReadingLink[] = [];
  const wanted = searchRequests(parsed, record, selected);
  if (withLinks && wanted.length) {
    if (!runtime.search) {
      notes.push("Reading links were not added because web search is off or not set up (Settings, Web search).");
    } else {
      for (const w of wanted) {
        signal.throwIfAborted();
        try {
          links.push(...verifyLinks(w.topicId, await runtime.search(w.query, signal)));
        } catch (error) {
          if (signal.aborted) throw error;
          notes.push(`No reading links for "${byId.get(w.topicId) ?? w.topicId}": ${error instanceof Error ? error.message : "search failed"}.`);
        }
      }
    }
  }

  // Given topics: their questions are replaced and those for other topics stay. Automatic: the choice follows the
  // record, so the whole set of questions is replaced. Links: a topic's saved links stay unless this run found new
  // ones for it, so a run that searches fewer topics, or none, removes no reading.
  const kept = auto ? [] : (existing?.questions ?? []).filter((q) => !selected.has(q.topicId) && byId.has(q.topicId));
  const found = new Set(links.map((l) => l.topicId));
  const keptLinks = (existing?.links ?? []).filter((l) => !found.has(l.topicId) && byId.has(l.topicId));
  const study: StudySet = { version: 1, sessionId: record.sessionId, generatedAt: runtime.now(), questions: [...kept, ...questions], links: [...keptLinks, ...links] };
  return { study, topicIds: [...selected], usage: usage.snapshot(), notes };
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
