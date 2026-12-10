// Builds the core's KgraphRuntime from the settings the extension already has (Language model tab).
// No new settings: the provider, model, base URL and key are the chat ones. Keys come in through the
// settings object (already decrypted by loadSettings) and are never logged or put into errors.
import { KgraphStepError } from "./core/errors.ts";
import type { KgraphRuntime, GenerateRequest, GenerateResult, RateRequest } from "./core/runtime.ts";
import type { TokenUsage } from "./core/types.ts";
import { PROVIDERS } from "../storage.ts";
import type { ExtensionSettings } from "../types.ts";
import { assertSecureBaseUrl } from "../utils.ts";
import { modelFetch } from "../model-fetch.ts";
import { activeWebIntegration } from "../web/registry.ts";
import { decideMany, decisionReady } from "../decision/index.ts";
import type { SearchHit } from "./core/types.ts";

type Fetch = typeof fetch;

const ERROR_TEXT_MAX = 300;

export function providerLabel(settings: Pick<ExtensionSettings, "provider">): string {
  return PROVIDERS.find((p) => p.id === settings.provider)?.label ?? settings.provider;
}

/** Throws an error that names the missing setting, or returns when the language model is ready. */
export function assertLanguageModelReady(settings: ExtensionSettings): void {
  const label = providerLabel(settings);
  const where = "Add it in Settings, Language model.";
  if (settings.provider === "gemini" && !settings.geminiApiKey.trim()) {
    throw new KgraphStepError(`The ${label} API key is missing. ${where}`);
  }
  if (settings.provider === "openai" && !settings.openaiApiKey.trim()) {
    throw new KgraphStepError(`The ${label} API key is missing. ${where}`);
  }
  if (settings.provider === "custom" && !settings.customBaseUrl.trim()) {
    throw new KgraphStepError(`The ${label} base URL is missing. ${where}`);
  }
}

const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);

function usageOf(input: number | undefined, output: number | undefined): TokenUsage | undefined {
  if (input === undefined && output === undefined) return undefined;
  return {
    ...(input !== undefined ? { inputTokens: input } : {}),
    ...(output !== undefined ? { outputTokens: output } : {}),
    totalTokens: (input ?? 0) + (output ?? 0),
  };
}

async function readJson(res: Response, label: string): Promise<Record<string, unknown>> {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${label} returned ${res.status} ${res.statusText}${text ? `: ${text.slice(0, ERROR_TEXT_MAX)}` : ""}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

const obj = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {});

async function post(fetchImpl: Fetch, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal, label: string) {
  try {
    return await modelFetch(url, { method: "POST", headers, body: JSON.stringify(body), signal }, { fetchImpl });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(`Could not reach ${label}: ${error instanceof Error ? error.message : "network error"}`);
  }
}

async function generateGemini(settings: ExtensionSettings, req: GenerateRequest, fetchImpl: Fetch): Promise<GenerateResult> {
  const model = settings.geminiModel || "gemini-3.8-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  // The key goes in a header, never in the URL.
  const res = await post(
    fetchImpl,
    url,
    { "Content-Type": "application/json", "x-goog-api-key": settings.geminiApiKey },
    {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: "user", parts: [{ text: req.prompt }] }],
      generationConfig: { responseMimeType: "application/json" },
    },
    req.signal,
    "Google Gemini",
  );
  const data = await readJson(res, "Google Gemini");
  const parts = obj(obj(asArray(data.candidates)[0]).content).parts;
  const text = asArray(parts).map((p) => (typeof obj(p).text === "string" ? (obj(p).text as string) : "")).join("").trim();
  if (!text) throw new Error("Google Gemini returned an empty response.");
  const meta = obj(data.usageMetadata);
  const usage = usageOf(num(meta.promptTokenCount), num(meta.candidatesTokenCount));
  return { text, ...(usage ? { usage } : {}) };
}

const asArray = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

async function generateOpenAiCompatible(
  { baseUrl, apiKey, model, label }: { baseUrl: string; apiKey: string; model: string; label: string },
  req: GenerateRequest,
  fetchImpl: Fetch,
): Promise<GenerateResult> {
  assertSecureBaseUrl(baseUrl);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await post(
    fetchImpl,
    `${baseUrl.replace(/\/$/, "")}/chat/completions`,
    headers,
    { model, messages: [{ role: "system", content: req.system }, { role: "user", content: req.prompt }] },
    req.signal,
    label,
  );
  const data = await readJson(res, label);
  const message = obj(obj(asArray(data.choices)[0]).message);
  const text = typeof message.content === "string" ? message.content.trim() : "";
  if (!text) throw new Error(`${label} returned an empty response.`);
  const raw = obj(data.usage);
  const usage = usageOf(num(raw.prompt_tokens), num(raw.completion_tokens));
  return { text, ...(usage ? { usage } : {}) };
}

/**
 * Search from the existing Web search settings, or undefined when web search is off or not set up.
 * Used only for the optional reading links of Suggest questions.
 */
export function createSearch(settings: ExtensionSettings): ((query: string, signal: AbortSignal) => Promise<SearchHit[]>) | undefined {
  const integration = activeWebIntegration(settings);
  if (!integration) return undefined;
  const tool = integration.module.listTools(settings).find((t) => t.name.endsWith("_search"));
  if (!tool) return undefined;
  return async (query, signal) => {
    signal.throwIfAborted();
    const result = (await integration.module.execute(tool.name, { query, max_results: 3 }, settings)) as { results?: unknown[] };
    return (Array.isArray(result?.results) ? result.results : []).map((r) => {
      const o = (typeof r === "object" && r !== null ? r : {}) as Record<string, unknown>;
      return { title: String(o.title ?? ""), url: String(o.url ?? ""), snippet: String(o.snippet ?? "") };
    });
  };
}

/**
 * The decision model from the existing Decision model settings, or undefined when none is set up. Used only by
 * the learning path's cohesion gate for unknown unknowns: every question is a score on the same scale, and all of
 * them go in one request. Only the questions and their state (topic labels and one sentence each) are sent,
 * never the conversation.
 */
export function createRate(settings: ExtensionSettings): ((req: RateRequest, signal: AbortSignal) => Promise<{ scores: Record<string, number>; usage?: TokenUsage }>) | undefined {
  if (settings.decisionProvider === "none" || !decisionReady(settings)) return undefined;
  return async (req, signal) => {
    signal.throwIfAborted();
    const questions = Object.fromEntries(Object.entries(req.questions).map(([name, instructions]) => [name, { type: "score", instructions, tiers: req.tiers }]));
    // The signal goes to the request itself, so Cancel stops the call in flight.
    const result = await decideMany({ settings, state: req.state, questions, signal });
    signal.throwIfAborted();
    const scores: Record<string, number> = {};
    for (const [name, answer] of Object.entries(result.answers)) if (typeof answer.value === "number" && Number.isFinite(answer.value)) scores[name] = answer.value;
    return { scores, ...(result.usage ? { usage: result.usage } : {}) };
  };
}

/**
 * The runtime for the current Language model settings. `search` comes from the Web search settings and is
 * used only for reading links. `rate` comes from the Decision model settings and is used only by the cohesion gate.
 */
export function createKgraphRuntime(
  settings: ExtensionSettings,
  { fetch: fetchImpl = globalThis.fetch.bind(globalThis), now = Date.now, makeId = () => crypto.randomUUID() }: { fetch?: Fetch; now?: () => number; makeId?: () => string } = {},
): KgraphRuntime {
  assertLanguageModelReady(settings);
  const label = providerLabel(settings);
  const search = createSearch(settings);
  const rate = createRate(settings);
  return {
    ...(rate ? { rate } : {}),
    now,
    makeId,
    ...(search ? { search } : {}),
    generate(req) {
      if (settings.provider === "gemini") return generateGemini(settings, req, fetchImpl);
      if (settings.provider === "openai") {
        return generateOpenAiCompatible(
          { baseUrl: settings.openaiBaseUrl || "https://api.openai.com/v1", apiKey: settings.openaiApiKey, model: settings.openaiModel || "gpt-6-luna", label },
          req,
          fetchImpl,
        );
      }
      return generateOpenAiCompatible(
        { baseUrl: settings.customBaseUrl, apiKey: settings.customApiKey, model: settings.customModel || "gpt-6-luna", label },
        req,
        fetchImpl,
      );
    },
  };
}
