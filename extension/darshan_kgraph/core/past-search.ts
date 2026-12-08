// Past-session search: compares the current session's profile with the profiles of other sessions (Jaccard
// on top words) and returns the best matches with a small part of their graphs, as TOON for the model.
import { jaccard, queryWords, sharedWords, type SessionProfile } from "./profile.ts";
import { encodeToon } from "./toon.ts";
import { rootOf, sameSession, type SessionRef } from "./root.ts";
import type { OntologyRecord } from "./types.ts";

export const PAST_DEFAULT_THRESHOLD = 0.5;
export const PAST_MAX_MATCHES = 5;
export const PAST_MAX_TOPICS = 15;
export const PAST_MAX_RELATIONS = 12;
export const PAST_MAX_CHARS = 12_000;
export const OFF_NOTE = "user prefers not to use old conversations";

export type PastSource = "live" | "archived";

export interface Candidate {
  profile: SessionProfile;
  source: PastSource;
  /** Loaded only for the matches. */
  loadRecord: () => Promise<OntologyRecord | null>;
}

export interface PastMatch {
  sessionId: string;
  rootAddress: string;
  title: string;
  source: PastSource;
  score: number;
  sharedWords: string[];
  writtenAt: number;
  record: OntologyRecord | null;
}

/** `exclude` is the current session: a candidate is the same session only when its session id and root address both match. */
export function rankCandidates(words: string[], candidates: Candidate[], threshold: number, exclude: SessionRef | null): { candidate: Candidate; score: number; shared: string[] }[] {
  return candidates
    .filter((c) => !exclude || !sameSession(c.profile, exclude))
    .map((c) => ({ candidate: c, score: jaccard(words, c.profile.topWords), shared: sharedWords(words, c.profile.topWords) }))
    .filter((m) => m.score > 0 && m.score >= threshold)
    .sort((a, b) => b.score - a.score || b.candidate.profile.writtenAt - a.candidate.profile.writtenAt)
    .slice(0, PAST_MAX_MATCHES);
}

export async function searchPastSessions(input: {
  current: SessionRef | null;
  /** The current session's profile words (saved, or computed from its saved ontology). */
  currentWords: string[];
  query?: string;
  live: Candidate[];
  archived: Candidate[];
  includeArchived: boolean;
  threshold: number;
}): Promise<{ matches: PastMatch[]; words: string[]; note?: string }> {
  const words = queryWords(input.currentWords, input.query);
  const pool = input.includeArchived ? [...input.live, ...input.archived] : input.live;
  const ranked = rankCandidates(words, pool, input.threshold, input.current);
  const matches: PastMatch[] = [];
  for (const m of ranked) {
    const record = await m.candidate.loadRecord().catch(() => null);
    const p = m.candidate.profile;
    matches.push({ sessionId: p.sessionId, rootAddress: rootOf(p), title: p.title, source: m.candidate.source, score: m.score, sharedWords: m.shared, writtenAt: p.writtenAt, record });
  }
  return { matches, words, ...(input.includeArchived ? {} : { note: OFF_NOTE }) };
}

function matchData(m: PastMatch, topics: number, relations: number) {
  const r = m.record;
  const label = new Map((r?.topics ?? []).map((t) => [t.id, t.label]));
  const name = (id: string) => label.get(id) ?? id;
  return {
    title: m.title || "(no title)",
    site: m.rootAddress || null,
    source: m.source,
    score: Math.round(m.score * 100) / 100,
    sharedWords: m.sharedWords,
    writtenAt: new Date(m.writtenAt).toISOString().slice(0, 10),
    mainTopic: r?.mainTopic ? name(r.mainTopic) : null,
    learningPath: (r?.path?.steps ?? []).map((s) => `${name(s.from)} -> ${name(s.to)}`).join("; ") || null,
    topics: (r?.topics ?? []).slice(0, topics).map((t) => ({ label: t.label, status: t.status ?? null, definition: t.definition })),
    relations: (r?.relations ?? [])
      .slice()
      .sort((a, b) => Number(b.origin === "session") - Number(a.origin === "session"))
      .slice(0, relations)
      .map((x) => ({ from: name(x.from), type: x.type, to: name(x.to) })),
  };
}

/** The tool result as TOON, cut to about 12 KB: first fewer topics and relations per match, then fewer matches. */
export function pastSearchToon(result: { matches: PastMatch[]; words: string[]; note?: string }, threshold: number): string {
  const head = { threshold, comparedWords: result.words, ...(result.note ? { note: result.note } : {}) };
  if (result.matches.length === 0) return encodeToon({ ...head, matches: [], result: "no past session is similar enough" });
  let topics = PAST_MAX_TOPICS;
  let relations = PAST_MAX_RELATIONS;
  let count = result.matches.length;
  for (;;) {
    const text = encodeToon({ ...head, matches: result.matches.slice(0, count).map((m) => matchData(m, topics, relations)) });
    if (text.length <= PAST_MAX_CHARS) return count < result.matches.length ? `${text}\nomittedMatches: ${result.matches.length - count}` : text;
    if (topics > 5 || relations > 4) {
      topics = Math.max(5, topics - 5);
      relations = Math.max(4, relations - 4);
    } else if (count > 1) {
      count -= 1;
    } else {
      return text.slice(0, PAST_MAX_CHARS);
    }
  }
}
