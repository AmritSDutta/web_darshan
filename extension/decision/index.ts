// Decision models: typed answers from exactly one active provider.

import { validateQuestion, validateQuestions, validateState, MAX_JEV_STATE_CHARS, MAX_TOOL_STATE_CHARS } from "./common.ts";
import type { DecisionQuestion, DecisionUsage, NormalizedAnswer } from "./common.ts";
import { decideManyWithJev, decideWithJev } from "./jev.ts";
import { decideManyWithGemini, decideWithGemini } from "./gemini.ts";
import { decideManyWithOpenAI, decideWithOpenAI } from "./openai.ts";
import type { DecisionProvider, ExtensionSettings } from "../types.ts";

export const DECISION_PROVIDERS = ["none", "jev", "gemini", "openai"] as const;

type ActiveDecisionProvider = Exclude<DecisionProvider, "none">;

interface ProviderAnswer extends NormalizedAnswer {
  model: string;
  usage?: DecisionUsage;
}

export interface DecideResult {
  provider: ActiveDecisionProvider;
  model: string;
  latencyMs: number;
  type: DecisionQuestion["type"];
  value: boolean | string | number;
  confidence?: number;
  probabilities?: Record<string, number>;
  legend?: Record<string, string>;
  /** Token usage, when the provider reports it. */
  usage?: DecisionUsage;
}

const KEY_FIELD: Record<ActiveDecisionProvider, "jevApiKey" | "geminiApiKey" | "openaiApiKey"> = {
  jev: "jevApiKey",
  gemini: "geminiApiKey",
  openai: "openaiApiKey",
};

const ADAPTERS: Record<
  ActiveDecisionProvider,
  (args: { settings: ExtensionSettings; state: string; question: DecisionQuestion; signal?: AbortSignal }) => Promise<ProviderAnswer>
> = {
  jev: decideWithJev,
  gemini: decideWithGemini,
  openai: decideWithOpenAI,
};

export function decisionReady(settings: Partial<ExtensionSettings> | undefined): boolean {
  const provider = settings?.decisionProvider;
  if (provider !== "jev" && provider !== "gemini" && provider !== "openai") return false;
  const field = KEY_FIELD[provider];
  return Boolean(String(settings?.[field] ?? "").trim());
}

export async function decide({
  settings,
  state,
  question,
  signal,
}: {
  settings: ExtensionSettings;
  state: string;
  question: unknown;
  /** Aborts the provider request in flight. */
  signal?: AbortSignal;
}): Promise<DecideResult> {
  if (!decisionReady(settings)) throw new Error("No decision provider is configured.");
  const clean = validateQuestion(question);
  validateState(state, MAX_JEV_STATE_CHARS);
  const provider = settings.decisionProvider;
  if (provider === "none") throw new Error("No decision provider is configured.");
  const start = Date.now();
  const answer = await ADAPTERS[provider]({ settings, state, question: clean, ...(signal ? { signal } : {}) });
  const result: DecideResult = {
    provider,
    model: answer.model,
    latencyMs: Date.now() - start,
    type: clean.type,
    value: answer.value!,
  };
  if (answer.confidence !== undefined) result.confidence = answer.confidence;
  if (answer.probabilities) result.probabilities = answer.probabilities;
  if (answer.legend) result.legend = answer.legend;
  if (answer.usage) result.usage = answer.usage;
  return result;
}

const MANY_ADAPTERS: Record<
  ActiveDecisionProvider,
  (args: { settings: ExtensionSettings; state: string; questions: Record<string, DecisionQuestion>; signal?: AbortSignal }) => Promise<{ model: string; answers: Record<string, NormalizedAnswer>; usage?: DecisionUsage }>
> = {
  jev: decideManyWithJev,
  gemini: decideManyWithGemini,
  openai: decideManyWithOpenAI,
};

export interface DecideManyResult {
  provider: ActiveDecisionProvider;
  model: string;
  latencyMs: number;
  /** One answer per question name. */
  answers: Record<string, NormalizedAnswer>;
  usage?: DecisionUsage;
}

/** Several named questions about one state, answered in one request by the active provider. */
export async function decideMany({
  settings,
  state,
  questions,
  signal,
}: {
  settings: ExtensionSettings;
  state: string;
  questions: unknown;
  signal?: AbortSignal;
}): Promise<DecideManyResult> {
  if (!decisionReady(settings)) throw new Error("No decision provider is configured.");
  const clean = validateQuestions(questions);
  validateState(state, MAX_JEV_STATE_CHARS);
  const provider = settings.decisionProvider;
  if (provider === "none") throw new Error("No decision provider is configured.");
  const start = Date.now();
  const result = await MANY_ADAPTERS[provider]({ settings, state, questions: clean, ...(signal ? { signal } : {}) });
  return { provider, model: result.model, latencyMs: Date.now() - start, answers: result.answers, ...(result.usage ? { usage: result.usage } : {}) };
}

export { getDecisionTools, isDecisionTool, executeDecisionTool, resetDecisionToolBudget, DECISION_BUDGET } from "./tool.ts";
export { MAX_TOOL_STATE_CHARS };
export type { DecisionUsage };
