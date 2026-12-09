// Session profiles: the top words of a session, compared with Jaccard similarity on word sets.
// No vectors, no embedding model and no embedding request of any kind.
import { fold, wellFormed } from "./text.ts";
import { isRootAddress } from "./root.ts";
import type { OntologyRecord, SessionMessage } from "./types.ts";

export const PROFILE_WORDS = 25;
export const PROFILE_CHAT_CHARS = 40_000;
export const LABEL_WEIGHT = 3;

export interface SessionProfile {
  version: 1;
  sessionId: string;
  /** Root address of the session's page (same value as on its record). Absent when the page had none. */
  rootAddress?: string;
  title: string;
  writtenAt: number;
  /** Top words, most frequent first. */
  topWords: string[];
  /** Session cluster number (see core/cluster.ts), written after Update and by Re-evaluate clusters. */
  cCluster?: number;
}

// A short English stop-word list, plus words that are frequent in any chat.
const STOP = new Set(
  (
    "a about above after again against all also am an and any are as at be because been before being below between both but by can " +
    "could did do does doing done down during each else even ever every few for from further get gets got had has have having he her " +
    "here hers herself him himself his how however i if in into is it its itself just let like make many may me might more most much " +
    "must my myself need no nor not now of off often on once one only or other our ours ourselves out over own per please quite rather " +
    "really same see she should show since so some such than thank thanks that the their theirs them themselves then there these they " +
    "thing things this those though through thus to too under until up upon us use used uses using very via want was way we well were " +
    "what when where whether which while who whom whose why will with within without would yes yet you your yours yourself yourselves " +
    "able answer ask asked assistant example explain help know mean means okay ok question say says tell user"
  ).split(" "),
);

/** Folded words of a text, without stop words, numbers and very short words. */
export function words(text: string): string[] {
  return fold(text)
    .split(" ")
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));
}

/** Counts words with a weight; first appearance breaks ties so the order is stable. */
function count(into: Map<string, { n: number; first: number }>, list: string[], weight: number, order: { i: number }) {
  for (const w of list) {
    const e = into.get(w);
    if (e) e.n += weight;
    else into.set(w, { n: weight, first: order.i++ });
  }
}

export function topWords(record: OntologyRecord | null, messages: SessionMessage[], limit = PROFILE_WORDS): string[] {
  const tally = new Map<string, { n: number; first: number }>();
  const order = { i: 0 };
  for (const t of record?.topics ?? []) count(tally, words(t.label), LABEL_WEIGHT, order);
  for (const t of record?.topics ?? []) count(tally, words(t.definition), 1, order);
  const chat = messages.map((m) => m.text).join("\n");
  count(tally, words(chat.length > PROFILE_CHAT_CHARS ? chat.slice(chat.length - PROFILE_CHAT_CHARS) : chat), 1, order);
  return [...tally.entries()]
    .sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first)
    .slice(0, limit)
    .map(([w]) => w);
}

export function buildProfile(input: { sessionId: string; rootAddress?: string; title: string; record: OntologyRecord | null; messages: SessionMessage[]; now: number }): SessionProfile {
  // The profile takes the record's root address, so the two copies are always equal.
  const rootAddress = input.record?.rootAddress ?? input.rootAddress ?? "";
  return { version: 1, sessionId: input.sessionId, ...(rootAddress ? { rootAddress } : {}), title: wellFormed(input.title), writtenAt: input.now, topWords: topWords(input.record, input.messages).map(wellFormed) };
}

/** Jaccard similarity of two word sets: shared words over all words. 0 when both are empty. */
export function jaccard(a: readonly string[], b: readonly string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  if (A.size === 0 && B.size === 0) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared += 1;
  return shared / (A.size + B.size - shared);
}

export function sharedWords(a: readonly string[], b: readonly string[]): string[] {
  const B = new Set(b);
  return [...new Set(a)].filter((w) => B.has(w));
}

/** The words to compare with: the query's words first, then the profile's, cut to the profile size. */
export function queryWords(profileWords: readonly string[], query?: string): string[] {
  const out: string[] = [];
  for (const w of [...(query ? words(query) : []), ...profileWords]) if (!out.includes(w)) out.push(w);
  return out.slice(0, PROFILE_WORDS);
}

/** Checks a stored profile. Embedding fields are not part of the format, so a profile that has one is refused. */
export function validateProfile(x: unknown, sessionId?: string): SessionProfile | null {
  if (typeof x !== "object" || x === null) return null;
  const p = x as Record<string, unknown>;
  const allowed = new Set(["version", "sessionId", "rootAddress", "title", "writtenAt", "topWords", "cCluster"]);
  if (Object.keys(p).some((k) => !allowed.has(k))) return null;
  if (p.version !== 1 || typeof p.sessionId !== "string" || !p.sessionId || (sessionId !== undefined && p.sessionId !== sessionId)) return null;
  if (p.rootAddress !== undefined && !isRootAddress(p.rootAddress)) return null;
  if (typeof p.title !== "string" || typeof p.writtenAt !== "number" || !Number.isFinite(p.writtenAt)) return null;
  if (!Array.isArray(p.topWords) || p.topWords.length > PROFILE_WORDS || !p.topWords.every((w) => typeof w === "string" && w.length <= 80)) return null;
  if (p.cCluster !== undefined && !isClusterNumber(p.cCluster)) return null;
  const rootAddress = typeof p.rootAddress === "string" ? p.rootAddress : "";
  return { version: 1, sessionId: wellFormed(p.sessionId), ...(rootAddress ? { rootAddress } : {}), title: wellFormed(p.title), writtenAt: p.writtenAt, topWords: (p.topWords as string[]).map(wellFormed), ...(p.cCluster !== undefined ? { cCluster: p.cCluster as number } : {}) };
}

/** A cluster number is a positive whole number. */
export function isClusterNumber(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 1_000_000;
}
