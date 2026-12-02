// builtin_define_word: English word meanings from Free Dictionary API (https://dictionaryapi.dev).

import { requestJson } from "../web/http.ts";
import { READ_ONLY_ANNOTATIONS } from "../web/result.ts";
import { activeWebIntegration, getWebTools } from "../web/registry.ts";
import type { ExtensionSettings, WebMcpTool } from "../types.ts";

export const DICTIONARY_TOOL_NAME = "builtin_define_word";
export const DICTIONARY_URL = "https://api.dictionaryapi.dev/api/v2/entries/en/";
export const DICTIONARY_BUDGET = Object.freeze({ maxCalls: 10 });
export const DICTIONARY_LIMITS = Object.freeze({ maxMeanings: 6, maxDefinitions: 3, maxRelated: 5, maxText: 500, maxWord: 64 });

const LABEL = "Dictionary";
const WORD_PATTERN = /^[\p{L}][\p{L}' -]*$/u;
export const BAD_WORD_ERROR =
  "Dictionary: give one English word or short phrase (letters, spaces, hyphens, apostrophes; at most 64 characters).";

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const DEFINITION: WebMcpTool = {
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

export function getDictionaryTools(): WebMcpTool[] {
  return [{ ...DEFINITION, annotations: { ...READ_ONLY_ANNOTATIONS } }];
}

export function isDictionaryTool(name: string): boolean {
  return name === DICTIONARY_TOOL_NAME;
}

let calls = 0;
export function resetDictionaryToolBudget(): void {
  calls = 0;
}

export function cleanWord(word: unknown): string {
  const text = typeof word === "string" ? word.trim().replace(/\s+/g, " ").toLowerCase() : "";
  if (!text || text.length > DICTIONARY_LIMITS.maxWord || !WORD_PATTERN.test(text)) throw new Error(BAD_WORD_ERROR);
  return text;
}

const clip = (value: unknown, max: number = DICTIONARY_LIMITS.maxText): string => {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

function addWords(into: string[], list: unknown, max = DICTIONARY_LIMITS.maxRelated): void {
  for (const value of Array.isArray(list) ? list : []) {
    const word = clip(value, DICTIONARY_LIMITS.maxWord);
    if (word && !into.includes(word) && into.length < max) into.push(word);
  }
}

export function trimEntries(json: unknown): Record<string, unknown> | null {
  const entries = (Array.isArray(json) ? json : []).filter(isObject);
  if (!entries.length) return null;
  const first = entries[0]!;
  const out: Record<string, unknown> = { word: clip(first.word, DICTIONARY_LIMITS.maxWord) };
  const phonetics = entries.flatMap((entry) => (Array.isArray(entry.phonetics) ? entry.phonetics : []));
  const phonetic = [first.phonetic, ...phonetics.map((item) => (isObject(item) ? item.text : undefined))]
    .map((value) => clip(value, DICTIONARY_LIMITS.maxWord))
    .find(Boolean);
  if (phonetic) out.phonetic = phonetic;

  const meanings: Array<Record<string, unknown>> = [];
  for (const entry of entries) {
    for (const rawMeaning of Array.isArray(entry.meanings) ? entry.meanings : []) {
      if (meanings.length >= DICTIONARY_LIMITS.maxMeanings) break;
      if (!isObject(rawMeaning)) continue;
      const definitions: Array<Record<string, unknown>> = [];
      const synonyms: string[] = [];
      const antonyms: string[] = [];
      for (const rawDefinition of Array.isArray(rawMeaning.definitions) ? rawMeaning.definitions : []) {
        if (!isObject(rawDefinition)) continue;
        const definition = clip(rawDefinition.definition);
        if (definition && definitions.length < DICTIONARY_LIMITS.maxDefinitions) {
          const item: Record<string, unknown> = { definition };
          const example = clip(rawDefinition.example);
          if (example) item.example = example;
          definitions.push(item);
        }
        addWords(synonyms, rawDefinition.synonyms);
        addWords(antonyms, rawDefinition.antonyms);
      }
      if (!definitions.length) continue;
      const meaning: Record<string, unknown> = {
        part_of_speech: clip(rawMeaning.partOfSpeech, DICTIONARY_LIMITS.maxWord) || "unknown",
        definitions,
      };
      addWords(synonyms, rawMeaning.synonyms);
      addWords(antonyms, rawMeaning.antonyms);
      if (synonyms.length) meaning.synonyms = synonyms;
      if (antonyms.length) meaning.antonyms = antonyms;
      meanings.push(meaning);
    }
  }
  if (!meanings.length) return null;
  out.meanings = meanings;
  const source = entries
    .flatMap((entry) => (Array.isArray(entry.sourceUrls) ? entry.sourceUrls : []))
    .find((url): url is string => typeof url === "string" && /^https:\/\//.test(url));
  if (source) out.source = clip(source, 300);
  const license = clip(isObject(first.license) ? first.license.name : undefined, 64);
  if (license) out.license = license;
  return out;
}

export function fallbackAdvice(settings: Partial<ExtensionSettings> | undefined): string {
  const search = activeWebIntegration(settings) ? getWebTools(settings).find((tool) => /_search$/.test(tool.name)) : null;
  return search
    ? `Use ${search.name} to look up its meaning instead.`
    : "Web search is off, so tell the user the word was not found and answer from what you know only if you are sure.";
}

export async function executeDictionaryTool(
  name: string,
  args: unknown,
  settings: Partial<ExtensionSettings>,
): Promise<Record<string, unknown>> {
  if (!isDictionaryTool(name)) throw new Error(`Unknown dictionary tool: ${name}`);
  if (calls >= DICTIONARY_BUDGET.maxCalls) throw new Error(`Dictionary lookup limit reached for this turn (${DICTIONARY_BUDGET.maxCalls}).`);
  calls += 1;
  const input = isObject(args) ? args : {};
  const word = cleanWord(input.word);
  const notFound = () => new Error(`No dictionary entry for "${word}". ${fallbackAdvice(settings)}`);
  let json: unknown;
  try {
    json = await requestJson<unknown>({ provider: LABEL, url: `${DICTIONARY_URL}${encodeURIComponent(word)}` });
  } catch (err) {
    const details = isObject(err) ? err : {};
    if (details.cancelled === true) throw err;
    if (details.status === 404) throw notFound();
    const reason = String(details.message ?? err).replace(/^Dictionary\s*/, "").slice(0, 200);
    throw new Error(`The dictionary lookup failed (${reason}). ${fallbackAdvice(settings)}`);
  }
  const trimmed = trimEntries(json);
  if (!trimmed) throw notFound();
  return trimmed;
}
