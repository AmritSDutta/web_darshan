// Decision models: typed answers from exactly one active provider.

import { validateQuestion, validateState, MAX_JEV_STATE_CHARS, MAX_TOOL_STATE_CHARS } from "./common.ts";
import type { DecisionQuestion, DecisionUsage, NormalizedAnswer } from "./common.ts";
import { decideWithJev } from "./jev.ts";
import { decideWithGemini } from "./gemini.ts";
import { decideWithOpenAI } from "./openai.ts";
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

export { getDecisionTools, isDecisionTool, executeDecisionTool, resetDecisionToolBudget, DECISION_BUDGET } from "./tool.ts";
export { MAX_TOOL_STATE_CHARS };
export type { DecisionUsage };
