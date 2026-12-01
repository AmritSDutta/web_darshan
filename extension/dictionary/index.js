// builtin_define_word: English word meanings from Free Dictionary API (https://dictionaryapi.dev).

import { requestJson } from "../web/http.js";
import { READ_ONLY_ANNOTATIONS } from "../web/result.js";
import { activeWebIntegration, getWebTools } from "../web/registry.js";

export const DICTIONARY_TOOL_NAME = "builtin_define_word";
export const DICTIONARY_URL = "https://api.dictionaryapi.dev/api/v2/entries/en/";
export const DICTIONARY_BUDGET = Object.freeze({ maxCalls: 10 });
export const DICTIONARY_LIMITS = Object.freeze({ maxMeanings: 6, maxDefinitions: 3, maxRelated: 5, maxText: 500, maxWord: 64 });

const LABEL = "Dictionary";
const WORD_PATTERN = /^[\p{L}][\p{L}' -]*$/u;
export const BAD_WORD_ERROR =
  "Dictionary: give one English word or short phrase (letters, spaces, hyphens, apostrophes; at most 64 characters).";

const DEFINITION = {
  name: DICTIONARY_TOOL_NAME,
  description:
    "Look up the meaning of an English word or short phrase in a dictionary. Returns its pronunciation, and for each " +
    "part of speech up to 3 definitions with examples, plus synonyms and antonyms. If the word is not found or the " +
    "lookup fails, the error says which web search tool to use instead.",
  inputSchema: {
    type: "object",
    properties: { word: { type: "string", description: 'The English word or short phrase, for example "serendipity".' } },
    required: ["word"],
  },
};

export function getDictionaryTools() {
  return [{ ...DEFINITION, annotations: { ...READ_ONLY_ANNOTATIONS } }];
}

export function isDictionaryTool(name) {
  return name === DICTIONARY_TOOL_NAME;
}

let calls = 0;
export function resetDictionaryToolBudget() {
  calls = 0;
}

export function cleanWord(word) {
  const text = typeof word === "string" ? word.trim().replace(/\s+/g, " ").toLowerCase() : "";
  if (!text || text.length > DICTIONARY_LIMITS.maxWord || !WORD_PATTERN.test(text)) throw new Error(BAD_WORD_ERROR);
  return text;
}

const clip = (value, max = DICTIONARY_LIMITS.maxText) => {
  const s = typeof value === "string" ? value.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

function addWords(into, list, max = DICTIONARY_LIMITS.maxRelated) {
  for (const w of Array.isArray(list) ? list : []) {
    const word = clip(w, DICTIONARY_LIMITS.maxWord);
    if (word && !into.includes(word) && into.length < max) into.push(word);
  }
  return into;
}

export function trimEntries(json) {
  const entries = Array.isArray(json) ? json.filter((e) => e && typeof e === "object") : [];
  if (!entries.length) return null;
  const out = { word: clip(entries[0].word, DICTIONARY_LIMITS.maxWord) };
  const phonetic = [entries[0].phonetic, ...entries.flatMap((e) => (Array.isArray(e.phonetics) ? e.phonetics.map((p) => p?.text) : []))]
    .map((p) => clip(p, DICTIONARY_LIMITS.maxWord))
    .find(Boolean);
  if (phonetic) out.phonetic = phonetic;

  const meanings = [];
  for (const entry of entries) {
    for (const m of Array.isArray(entry.meanings) ? entry.meanings : []) {
      if (meanings.length >= DICTIONARY_LIMITS.maxMeanings) break;
      const definitions = [];
      const synonyms = [];
      const antonyms = [];
      for (const d of Array.isArray(m?.definitions) ? m.definitions : []) {
        const definition = clip(d?.definition);
        if (definition && definitions.length < DICTIONARY_LIMITS.maxDefinitions) {
          const item = { definition };
          const example = clip(d?.example);
          if (example) item.example = example;
          definitions.push(item);
        }
        addWords(synonyms, d?.synonyms);
        addWords(antonyms, d?.antonyms);
      }
      if (!definitions.length) continue;
      const meaning = { part_of_speech: clip(m?.partOfSpeech, DICTIONARY_LIMITS.maxWord) || "unknown", definitions };
      addWords(synonyms, m?.synonyms);
      addWords(antonyms, m?.antonyms);
      if (synonyms.length) meaning.synonyms = synonyms;
      if (antonyms.length) meaning.antonyms = antonyms;
      meanings.push(meaning);
    }
  }
  if (!meanings.length) return null;
  out.meanings = meanings;
  const source = entries.flatMap((e) => (Array.isArray(e.sourceUrls) ? e.sourceUrls : [])).find((u) => typeof u === "string" && /^https:\/\//.test(u));
  if (source) out.source = clip(source, 300);
  const license = clip(entries[0].license?.name, 64);
  if (license) out.license = license;
  return out;
}

export function fallbackAdvice(settings) {
  const search = activeWebIntegration(settings) ? getWebTools(settings).find((t) => /_search$/.test(t.name)) : null;
  return search
    ? `Use ${search.name} to look up its meaning instead.`
    : "Web search is off, so tell the user the word was not found and answer from what you know only if you are sure.";
}

export async function executeDictionaryTool(name, args, settings) {
  if (!isDictionaryTool(name)) throw new Error(`Unknown dictionary tool: ${name}`);
  if (calls >= DICTIONARY_BUDGET.maxCalls) throw new Error(`Dictionary lookup limit reached for this turn (${DICTIONARY_BUDGET.maxCalls}).`);
  calls += 1;
  const word = cleanWord(args?.word);
  const notFound = () => new Error(`No dictionary entry for "${word}". ${fallbackAdvice(settings)}`);
  let json;
  try {
    json = await requestJson({ provider: LABEL, url: `${DICTIONARY_URL}${encodeURIComponent(word)}` });
  } catch (err) {
    if (err?.cancelled) throw err;
    if (err?.status === 404) throw notFound();
    const reason = String(err?.message || err).replace(/^Dictionary\s*/, "").slice(0, 200);
    throw new Error(`The dictionary lookup failed (${reason}). ${fallbackAdvice(settings)}`);
  }
  const trimmed = trimEntries(json);
  if (!trimmed) throw notFound();
  return trimmed;
}
