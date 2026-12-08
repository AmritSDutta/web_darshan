import { KgraphStepError } from "./errors.ts";

/** Reads the JSON object a model returned, even inside a code fence or after a sentence. */
export function extractJson(text: string): unknown {
  const stripped = text.replace(/```(?:json)?/gi, "");
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start < 0 || end <= start) throw new KgraphStepError("The language model did not return a JSON object.");
  try {
    return JSON.parse(stripped.slice(start, end + 1));
  } catch {
    throw new KgraphStepError("The language model returned JSON that could not be read.");
  }
}
