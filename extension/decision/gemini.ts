// Gemini adapter: Google's Decisions API, POST https://generativelanguage.googleapis.com/v1beta/decisions.

import { requestJson } from "../web/http.ts";
import { readDecisionUsage, legendFor, validateState, MAX_JEV_STATE_CHARS } from "./common.ts";
import type { DecisionQuestion, DecisionUsage, NormalizedAnswer } from "./common.ts";
import type { ExtensionSettings } from "../types.ts";

const DECISIONS_URL = "https://generativelanguage.googleapis.com/v1beta/decisions";
const LABEL = "Gemini";

interface DecisionsResponse {
  answers?: { decision?: unknown };
}

interface DecisionResult extends NormalizedAnswer {
  model: string;
  usage?: DecisionUsage;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function mapQuestion(question: DecisionQuestion): Record<string, unknown> {
  const instructions = question.instructions;
  if (question.type === "yes_no") return { type: "noul", ...(instructions ? { instructions } : {}) };
  if (question.type === "choice") {
    return {
      type: "choice",
      ...(instructions ? { instructions } : {}),
      criteria: Object.fromEntries(question.options.map((option) => [option.value, option.description])),
    };
  }
  return { type: "score", ...(instructions ? { instructions } : {}), criteria: question.tiers };
}

const isNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const bad = (reason: string) => new Error(`${LABEL}: ${reason}`);

function parseAnswer(question: DecisionQuestion, answer: unknown): NormalizedAnswer {
  if (!isObject(answer)) throw bad("the response has no decision answer.");
  const out: NormalizedAnswer = {};
  if (question.type === "yes_no") {
    if (!isNumber(answer.noul) || answer.noul < 0 || answer.noul > 1) throw bad('"noul" must be a number from 0 to 1.');
    out.value = answer.noul >= 0.5;
  } else if (question.type === "choice") {
    const choice = answer.choice;
    if (typeof choice !== "string" || !question.options.some((option) => option.value === choice)) throw bad('"choice" is not one of the options.');
    out.value = choice;
    const probabilities = answer.probabilities;
    if (isObject(probabilities)) {
      const probs: Record<string, number> = {};
      for (const option of question.options) {
        const p = probabilities[option.value];
        if (isNumber(p)) probs[option.value] = p;
      }
      if (Object.keys(probs).length) out.probabilities = probs;
    }
  } else {
    const top = question.tiers.length - 1;
    const score = answer.score;
    if (!isNumber(score) || score < 0 || score > top) throw bad(`"score" must be a number from 0 to ${top}.`);
    out.value = score + 1;
    out.legend = legendFor(question);
  }
  if (isNumber(answer.confidence)) out.confidence = answer.confidence;
  return out;
}

export async function decideWithGemini({
  settings,
  state,
  question,
  signal,
}: {
  settings: ExtensionSettings;
  state: string;
  question: DecisionQuestion;
  signal?: AbortSignal;
}): Promise<DecisionResult> {
  const key = settings.geminiApiKey;
  validateState(state, MAX_JEV_STATE_CHARS);
  const model = settings.decisionGeminiModel;
  const data = await requestJson<DecisionsResponse>({
    provider: LABEL,
    url: DECISIONS_URL,
    method: "POST",
    headers: { "x-goog-api-key": key },
    body: { model, input: state, questions: { decision: mapQuestion(question) } },
    secrets: [key],
    signal,
  });
  const usage = readDecisionUsage(data);
  return { model, ...parseAnswer(question, data?.answers?.decision), ...(usage ? { usage } : {}) };
}

/** Several named questions about one state, in one request; one answer per name. */
export async function decideManyWithGemini({
  settings,
  state,
  questions,
  signal,
}: {
  settings: ExtensionSettings;
  state: string;
  questions: Record<string, DecisionQuestion>;
  signal?: AbortSignal;
}): Promise<{ model: string; answers: Record<string, NormalizedAnswer>; usage?: DecisionUsage }> {
  const key = settings.geminiApiKey;
  validateState(state, MAX_JEV_STATE_CHARS);
  const model = settings.decisionGeminiModel;
  const data = await requestJson<{ answers?: Record<string, unknown> }>({
    provider: LABEL,
    url: DECISIONS_URL,
    method: "POST",
    headers: { "x-goog-api-key": key },
    body: { model, input: state, questions: Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, mapQuestion(q)])) },
    secrets: [key],
    signal,
  });
  const answers = Object.fromEntries(Object.entries(questions).map(([name, q]) => [name, parseAnswer(q, data?.answers?.[name])]));
  const usage = readDecisionUsage(data);
  return { model, answers, ...(usage ? { usage } : {}) };
}
