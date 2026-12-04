// LLM-free highlighting: ranks the visible text against the user's own words and highlights the best
// matches. Nothing is sent to a model or over the network. Matching is lexical (stop words removed,
// light stemming, BM25 scoring), so it finds the user's words and their inflections, not synonyms.
// The model-driven alternative lives in page-highlight.ts.

import { MAX_PASSAGE_CHARS, type PageViewCommand, type PageViewResult } from "./page-highlight.ts";

export const LOCAL_MAX_PASSAGES = 8;
export const LOCAL_MIN_RELATIVE_SCORE = 0.4;
const MIN_UNIT_CHARS = 3;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

const STOP_WORDS = new Set(
  ("a about above after again against all also am an and any are as at be because been before being below between both " +
    "but by can could did do does doing down during each few for from further had has have having he her here hers him his " +
    "how i if in into is it its just me more most my no nor not of off on once only or other our out over own same she " +
    "should so some such than that the their them then there these they this those through to too under until up very " +
    "was we were what when where which while who whom why will with would you your show find highlight tell give list " +
    "mention mentions").split(" "),
);

/** Light English stemmer: enough to join plurals and common verb endings, never aggressive. */
export function stem(word: string): string {
  let w = word;
  if (w.length <= 3) return w;
  if (w.endsWith("sses")) return w.slice(0, -2);
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  for (const suffix of ["ingly", "edly", "ing", "ed", "ly"]) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
      w = w.slice(0, -suffix.length);
      if (/([^aeiou])\1$/.test(w)) w = w.slice(0, -1);
      return w;
    }
  }
  if (w.endsWith("es") && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}

export function tokenize(text: string): string[] {
  return String(text || "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Meaningful, stemmed, de-duplicated query terms. */
export function queryTerms(query: string): string[] {
  const terms = tokenize(query)
    .filter((t) => !STOP_WORDS.has(t) && (t.length > 1 || /\d/.test(t)))
    .map(stem);
  return [...new Set(terms)];
}

/** Lines of the visible text, further split into sentences so long paragraphs highlight only what matches. */
export function splitUnits(text: string): string[] {
  const units: string[] = [];
  for (const line of String(text || "").split("\n")) {
    const trimmed = line.replace(/\s+/g, " ").trim();
    if (trimmed.length < MIN_UNIT_CHARS) continue;
    for (const part of trimmed.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"'(\[])/u)) {
      const unit = part.trim();
      if (unit.length >= MIN_UNIT_CHARS) units.push(unit.slice(0, MAX_PASSAGE_CHARS));
    }
  }
  return units;
}

export interface LocalRanking {
  passages: string[];
  terms: string[];
}

export function rankVisibleText(query: string, text: string, maxPassages = LOCAL_MAX_PASSAGES): LocalRanking {
  const terms = queryTerms(query);
  if (!terms.length) return { passages: [], terms };
  const units = splitUnits(text);
  const docs = units.map((u) => tokenize(u).map(stem));
  const n = docs.length;
  if (!n) return { passages: [], terms };
  const avgLen = docs.reduce((sum, d) => sum + d.length, 0) / n || 1;

  const df = new Map<string, number>();
  for (const term of terms) df.set(term, docs.filter((d) => d.includes(term)).length);

  const scored: Array<{ index: number; score: number }> = [];
  docs.forEach((doc, index) => {
    const counts = new Map<string, number>();
    for (const token of doc) counts.set(token, (counts.get(token) || 0) + 1);
    let score = 0;
    for (const term of terms) {
      const tf = counts.get(term) || 0;
      if (!tf) continue;
      const idf = Math.log(1 + (n - df.get(term)! + 0.5) / (df.get(term)! + 0.5));
      score += (idf * tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + (BM25_B * doc.length) / avgLen));
    }
    if (score > 0) scored.push({ index, score });
  });
  if (!scored.length) return { passages: [], terms };

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const cutoff = scored[0]!.score * LOCAL_MIN_RELATIVE_SCORE;
  const picked = scored
    .filter((s) => s.score >= cutoff)
    .slice(0, maxPassages)
    .sort((a, b) => a.index - b.index);
  return { passages: [...new Set(picked.map((s) => units[s.index]!))], terms };
}

export interface LocalHighlightOutcome {
  ok: boolean;
  message: string;
  highlighted: number;
}

/**
 * Read the visible text, rank it against the query, and highlight the winners.
 * `run` executes a page command in the active tab (one chrome.scripting call per command).
 */
export async function llmFreeHighlight(
  query: string,
  run: (cmd: PageViewCommand) => Promise<PageViewResult | undefined>,
): Promise<LocalHighlightOutcome> {
  if (!queryTerms(query).length) {
    return { ok: false, highlighted: 0, message: "Type the words or topic to look for, for example \"refund policy\"." };
  }
  const read = await run({ action: "read" });
  if (!read?.ok) return { ok: false, highlighted: 0, message: String(read?.error || "The page could not be read.") };

  const { passages, terms } = rankVisibleText(query, String(read.text || ""));
  if (!passages.length) {
    await run({ action: "clear" });
    return { ok: true, highlighted: 0, message: `Nothing on screen matches: ${terms.join(", ")}.` };
  }
  const result = await run({ action: "highlight", passages });
  if (!result?.ok) return { ok: false, highlighted: 0, message: String(result?.error || "Highlighting failed.") };
  const count = Number.isInteger(result.highlighted) ? (result.highlighted as number) : 0;
  return {
    ok: true,
    highlighted: count,
    message: `Highlighted ${count} passage${count === 1 ? "" : "s"} on screen for: ${terms.join(", ")}. This match is by words only, with no AI model involved.`,
  };
}
