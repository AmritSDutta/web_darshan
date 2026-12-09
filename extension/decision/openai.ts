// OpenAI decision adapter: POST <base URL>/decisions with chat/completions fallback on 404/405.

import { requestJson } from "../web/http.ts";
import { assertSecureBaseUrl } from "../utils.ts";
import { buildAnswerSchema, buildManyPrompt, buildManySchema, buildPrompt, legendFor, normalizeLlmAnswer, parseJsonText, readDecisionUsage } from "./common.ts";
import type { DecisionQuestion, DecisionUsage, NormalizedAnswer } from "./common.ts";
import type { ExtensionSettings } from "../types.ts";

const LABEL = "OpenAI";

interface ChatMessage {
  refusal?: unknown;
  content?: unknown;
}

interface OpenAIResponse {
  choices?: Array<{ message?: ChatMessage }>;
}

interface DecisionsResponse {
  answers?: unknown[];
}

interface DecisionResult extends NormalizedAnswer {
  model: string;
  usage?: DecisionUsage;
}

interface HttpError {
  status?: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

async function post({
  url,
  key,
  model,
  content,
  responseFormat,
  signal,
}: {
  url: string;
  key: string;
  model: string;
  content: string;
  responseFormat: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<OpenAIResponse> {
  return requestJson<OpenAIResponse>({
    provider: LABEL,
    url,
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: { model, messages: [{ role: "user", content }], response_format: responseFormat, temperature: 0 },
    secrets: [key],
    signal,
  });
}

const DEFAULT_INSTRUCTIONS = {
  yes_no: "Is the condition described in the input true?",
  choice: "Which option best fits the input?",
  score: "Rate the input on the supplied levels.",
} as const;

const isProb = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;

function isHttpStatus(err: unknown, statuses: number[]): boolean {
  if (!isObject(err)) return false;
  const status = (err as HttpError).status;
  return typeof status === "number" && statuses.includes(status);
}

function toDecisionQuestion(question: DecisionQuestion, name = "decision"): Record<string, unknown> {
  const base = { name, instructions: question.instructions || DEFAULT_INSTRUCTIONS[question.type] };
  if (question.type === "yes_no") return { type: "predicate", ...base };
  if (question.type === "choice") return { type: "choice", ...base, choices: question.options.map((option) => ({ value: option.value, description: option.description })) };
  return { type: "score", ...base, levels: question.tiers.map((tier) => ({ label: tier })) };
}

async function decideWithDecisionsApi({
  base,
  key,
  model,
  state,
  question,
  signal,
}: {
  base: string;
  key: string;
  model: string;
  state: string;
  question: DecisionQuestion;
  signal?: AbortSignal;
}): Promise<DecisionResult> {
  const data = await requestJson<DecisionsResponse>({
    provider: LABEL,
    url: `${base}/decisions`,
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: { model, input: state, questions: [toDecisionQuestion(question)] },
    secrets: [key],
    signal,
  });
  const usage = readDecisionUsage(data);
  return { model, ...parseDecisionsAnswer(question, data?.answers?.[0]), ...(usage ? { usage } : {}) };
}

/** Reads one answer of the Decisions API for its question. */
function parseDecisionsAnswer(question: DecisionQuestion, answer: unknown): NormalizedAnswer {
  const bad = (reason: string) => new Error(`${LABEL}: ${reason}`);
  if (isObject(answer) && answer.type === "refusal") throw bad("the model refused to answer.");
  if (question.type === "yes_no") {
    if (!isObject(answer) || answer.type !== "predicate" || !isProb(answer.probability)) throw bad("the response has no predicate probability from 0 to 1.");
    return { value: answer.probability >= 0.5 };
  }
  const out: NormalizedAnswer = { value: undefined };
  if (question.type === "choice") {
    if (!isObject(answer) || answer.type !== "choice" || typeof answer.choice !== "string" || !question.options.some((option) => option.value === answer.choice)) throw bad('the response "choice" is not one of the options.');
    out.value = answer.choice;
    const probs: Record<string, number> = {};
    const probabilities = isObject(answer) && Array.isArray(answer.probabilities) ? answer.probabilities : [];
    for (const p of probabilities) {
      if (!isObject(p)) continue;
      const value = p.value;
      const probability = p.probability;
      if (typeof value === "string" && question.options.some((option) => option.value === value) && isProb(probability)) probs[value] = probability;
    }
    if (Object.keys(probs).length) out.probabilities = probs;
  } else {
    const top = question.tiers.length - 1;
    const score = isObject(answer) ? answer.score : undefined;
    if (!isObject(answer) || answer.type !== "score" || typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > top) throw bad(`the response "score" must be a number from 0 to ${top}.`);
    out.value = score + 1;
    out.legend = legendFor(question);
  }
  const confidence = isObject(answer) ? answer.confidence : undefined;
  if (isProb(confidence)) out.confidence = confidence;
  return out;
}

export async function decideWithOpenAI({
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
  const key = settings.openaiApiKey;
  const model = settings.decisionOpenaiModel;
  const base = settings.openaiBaseUrl;
  assertSecureBaseUrl(base);
  try {
    return await decideWithDecisionsApi({ base, key, model, state, question, signal });
  } catch (err) {
    if (!isHttpStatus(err, [404, 405])) throw err;
  }
  const url = `${base}/chat/completions`;
  const schema = buildAnswerSchema(question);
  const prompt = buildPrompt({ state, question });

  let data: OpenAIResponse;
  try {
    data = await post({ url, key, model, content: prompt, signal, responseFormat: { type: "json_schema", json_schema: { name: "decision", strict: true, schema } } });
  } catch (err) {
    if (!isHttpStatus(err, [400])) throw err;
    const content = `${prompt}\n\nReturn a single JSON object that matches this JSON Schema, and nothing else:\n${JSON.stringify(schema)}`;
    data = await post({ url, key, model, content, signal, responseFormat: { type: "json_object" } });
  }
  const message = data?.choices?.[0]?.message;
  if (message?.refusal) throw new Error(`${LABEL}: the model refused to answer.`);
  const text = typeof message?.content === "string" ? message.content : "";
  if (!text.trim()) throw new Error(`${LABEL}: the response had no content.`);
  const usage = readDecisionUsage(data);
  return { model, ...normalizeLlmAnswer(question, parseJsonText(text, LABEL), LABEL), ...(usage ? { usage } : {}) };
}

/** Several named questions about one state, in one request: the Decisions API, or one JSON answer from chat/completions. */
export async function decideManyWithOpenAI({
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
  const key = settings.openaiApiKey;
  const model = settings.decisionOpenaiModel;
  const base = settings.openaiBaseUrl;
  assertSecureBaseUrl(base);
  const names = Object.keys(questions);
  try {
    const data = await requestJson<DecisionsResponse>({
      provider: LABEL,
      url: `${base}/decisions`,
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: { model, input: state, questions: names.map((name) => toDecisionQuestion(questions[name]!, name)) },
      secrets: [key],
      signal,
    });
    const list = Array.isArray(data?.answers) ? data.answers : [];
    // Answers carry their question's name; without one, they come in the order of the questions.
    const byName = (name: string, i: number) => list.find((a) => isObject(a) && a.name === name) ?? list[i];
    const answers = Object.fromEntries(names.map((name, i) => [name, parseDecisionsAnswer(questions[name]!, byName(name, i))]));
    const usage = readDecisionUsage(data);
    return { model, answers, ...(usage ? { usage } : {}) };
  } catch (err) {
    if (!isHttpStatus(err, [404, 405])) throw err;
  }
  const url = `${base}/chat/completions`;
  const schema = buildManySchema(questions);
  const prompt = buildManyPrompt({ state, questions });
  let data: OpenAIResponse;
  try {
    data = await post({ url, key, model, content: prompt, signal, responseFormat: { type: "json_schema", json_schema: { name: "decisions", strict: true, schema } } });
  } catch (err) {
    if (!isHttpStatus(err, [400])) throw err;
    const content = `${prompt}\n\nReturn a single JSON object that matches this JSON Schema, and nothing else:\n${JSON.stringify(schema)}`;
    data = await post({ url, key, model, content, signal, responseFormat: { type: "json_object" } });
  }
  const message = data?.choices?.[0]?.message;
  if (message?.refusal) throw new Error(`${LABEL}: the model refused to answer.`);
  const text = typeof message?.content === "string" ? message.content : "";
  if (!text.trim()) throw new Error(`${LABEL}: the response had no content.`);
  const parsed = parseJsonText(text, LABEL);
  const obj = isObject(parsed) ? parsed : {};
  const answers = Object.fromEntries(names.map((name) => [name, normalizeLlmAnswer(questions[name]!, obj[name], LABEL)]));
  const usage = readDecisionUsage(data);
  return { model, answers, ...(usage ? { usage } : {}) };
}
