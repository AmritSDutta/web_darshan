import { toOpenAITools, toGeminiDeclarations, capTools, systemInstruction, withToolDate } from "./schema.ts";
import { renderPrompt } from "./prompts/index.ts";
import type { ChatHistoryEntry, ChatReply, ExtensionSettings, SendPromptArgs, TokenUsage, WebMcpTool } from "./types.ts";
import { assertSecureBaseUrl } from "./utils.ts";
import { modelFetch } from "./model-fetch.ts";

interface GeminiFunctionCall { name: string; args?: Record<string, unknown> }
interface GeminiPart { text?: string; functionCall?: GeminiFunctionCall }
interface GeminiResponse { usageMetadata?: Record<string, unknown>; candidates?: Array<{ content?: { parts?: GeminiPart[] } }> }
interface OpenAIToolCall { id: string; function?: { name?: string; arguments?: string } }
interface OpenAIMessage { content?: string | null; tool_calls?: OpenAIToolCall[] }
interface OpenAIResponse { usage?: Record<string, unknown>; choices?: Array<{ message?: OpenAIMessage }> }
interface ToolCall { id?: string; name?: string; args?: Record<string, unknown> }
interface ToolCallResult extends ToolCall { ok: boolean; result?: unknown; error?: string }

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const asNumber = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    return res.text().then((text) => {
      throw new Error(`${res.status} ${res.statusText}${text ? `: ${text.slice(0, 400)}` : ""}`);
    });
  }
  return res.json() as Promise<T>;
}

// A page can return a result of any size. Past this many characters the model
// receives a truncated copy, so one call cannot run up the whole token bill.
const MAX_RESULT_CHARS = 32000;

function stringifyResult(value: unknown): string {
  let text;
  if (value == null) text = "null";
  else if (typeof value === "string") text = value;
  else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = String(value);
    }
  }
  if (text.length <= MAX_RESULT_CHARS) return text;
  return `${text.slice(0, MAX_RESULT_CHARS)} [truncated ${text.length - MAX_RESULT_CHARS} chars]`;
}

// For providers that take the raw value: unchanged when it fits, otherwise the
// truncated string from stringifyResult.
export function cappedResult(value: unknown): unknown {
  const text = stringifyResult(value);
  return text.length > MAX_RESULT_CHARS ? text : value;
}

async function runToolLoop({ calls, executeTool, log }: { calls: ToolCall[]; executeTool: SendPromptArgs["executeTool"]; log: SendPromptArgs["log"] }): Promise<ToolCallResult[]> {
  const responses: ToolCallResult[] = [];
  for (const call of calls) {
    const encoded = call.name;
    const match = /^_(\d+)_(.+)$/.exec(String(encoded || ""));
    const frameId = match ? parseInt(match[1], 10) : null;
    const name = match ? match[2] : String(encoded || "");
    const args = call.args || {};
    log(`AI calling tool "${name}" with ${JSON.stringify(args)}`);
    try {
      const result = await executeTool(name, args, frameId);
      log(`Tool "${name}" result: ${stringifyResult(result)}`);
      responses.push({ ...call, ok: true, result });
    } catch (error) {
      const message = errorMessage(error);
      log(`Error executing tool "${name}": ${message}`);
      responses.push({ ...call, ok: false, error: message });
    }
  }
  return responses;
}

async function geminiChat({ settings, message, history, tools, executeTool, log, systemExtra = [] }: SendPromptArgs): Promise<ChatReply> {
  const model = settings.geminiModel || "gemini-3.8-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  // The key travels in a header rather than the URL query, where it could be
  // picked up by logs and diagnostics.
  const headers: Record<string, string> = { "Content-Type": "application/json", "x-goog-api-key": settings.geminiApiKey };
  const contents: Array<Record<string, unknown>> = [
    ...history.map((entry) => ({ ...entry })),
    { role: "user", parts: [{ text: message }] },
  ];
  const bodyBase: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: systemInstruction(systemExtra, settings.persona) }] },
    tools: [{ functionDeclarations: toGeminiDeclarations(tools) }],
  };

  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalCachedTokens = 0;

  for (let step = 0; step < 8; step++) {
    const data = await modelFetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...bodyBase, contents }),
    }).then((res) => json<GeminiResponse>(res));

    const meta = data.usageMetadata;
    if (meta) {
      const prompt = asNumber(meta.promptTokenCount ?? meta.prompt_token_count);
      const completion = asNumber(meta.candidatesTokenCount ?? meta.candidates_token_count);
      const cached = asNumber(meta.cachedContentTokenCount ?? meta.cached_content_token_count);
      totalPromptTokens = prompt;
      totalCompletionTokens += completion;
      if (cached > 0) totalCachedTokens = Math.max(totalCachedTokens, cached);
    }

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const functionCalls: ToolCall[] = parts.flatMap((part) =>
      part.functionCall ? [{ name: part.functionCall.name, args: part.functionCall.args || {} }] : [],
    );
    const text = parts.map((part) => part.text).filter((value): value is string => typeof value === "string").join("\n").trim();

    if (!functionCalls.length) {
      if (!text) throw new Error("Gemini returned an empty response");
      const usage: TokenUsage | null = (totalPromptTokens > 0 || totalCompletionTokens > 0) ? {
        promptTokens: totalPromptTokens,
        completionTokens: totalCompletionTokens,
        totalTokens: totalPromptTokens + totalCompletionTokens,
        ...(totalCachedTokens > 0 ? { cachedTokens: totalCachedTokens } : {}),
      } : null;
      log(`AI result: ${text}`, { usage });
      history.push({ role: "user", parts: [{ text: message }] });
      history.push({ role: "model", parts: parts.length ? parts : [{ text }] });
      return { text, usage };
    }

    contents.push({ role: "model", parts });
    const results = await runToolLoop({ calls: functionCalls, executeTool, log });
    contents.push({
      role: "user",
      parts: results.map((r) => ({
        functionResponse: {
          name: r.name ?? "",
          response: r.ok ? { result: cappedResult(r.result) } : { error: r.error },
        },
      })),
    });
  }
  throw new Error("Gemini tool loop exceeded 8 steps");
}

async function openaiCompatibleChat({
  baseUrl,
  apiKey,
  model,
  message,
  history,
  tools,
  executeTool,
  log,
  systemExtra = [],
  persona,
}: {
  baseUrl: string;
  apiKey: string;
  model: string;
  message: string;
  history: ChatHistoryEntry[];
  tools: WebMcpTool[];
  executeTool: SendPromptArgs["executeTool"];
  log: SendPromptArgs["log"];
  systemExtra?: string[];
  persona?: unknown;
}) {
  assertSecureBaseUrl(baseUrl);
  const url = `${baseUrl.replace(/\/$/, "")}/chat/completions`;
  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: systemInstruction(systemExtra, persona) },
    ...history.map((entry) => ({ ...entry })),
    { role: "user", content: message },
  ];
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const openaiTools = toOpenAITools(tools);

  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalCachedTokens = 0;
  let forceReasoningNone = false;

  for (let step = 0; step < 8; step++) {
    const post = (withReasoningNone: boolean) =>
      modelFetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages,
          tools: openaiTools.length ? openaiTools : undefined,
          tool_choice: openaiTools.length ? "auto" : undefined,
          ...(withReasoningNone ? { reasoning_effort: "none" } : {}),
        }),
      });
    let res = await post(forceReasoningNone);
    if (!res.ok && res.status === 400 && !forceReasoningNone && openaiTools.length) {
      const errText = await res.text().catch(() => "");
      if (errText.includes("reasoning_effort")) {
        forceReasoningNone = true;
        res = await post(true);
      } else {
        throw new Error(`${res.status} ${res.statusText}${errText ? `: ${errText.slice(0, 400)}` : ""}`);
      }
    }
    const data = await json<OpenAIResponse>(res);

    const raw = data.usage;
    if (raw) {
      const prompt = asNumber(raw.prompt_tokens);
      const completion = asNumber(raw.completion_tokens);
      const details = raw.prompt_tokens_details;
      const cached = asNumber(isObject(details) ? details.cached_tokens : undefined) || asNumber(raw.cached_tokens);
      totalPromptTokens = prompt;
      totalCompletionTokens += completion;
      if (cached > 0) totalCachedTokens = Math.max(totalCachedTokens, cached);
    }

    const choice = data.choices?.[0]?.message;
    if (!choice) throw new Error("Empty chat completion");
    messages.push({ ...choice });
    const toolCalls = choice.tool_calls || [];
    if (!toolCalls.length) {
      const text = (choice.content || "").trim();
      if (!text) throw new Error("Model returned no text");
      const usage: TokenUsage | null = (totalPromptTokens > 0 || totalCompletionTokens > 0) ? {
        promptTokens: totalPromptTokens,
        completionTokens: totalCompletionTokens,
        totalTokens: totalPromptTokens + totalCompletionTokens,
        ...(totalCachedTokens > 0 ? { cachedTokens: totalCachedTokens } : {}),
      } : null;
      log(`AI result: ${text}`, { usage });
      history.push({ role: "user", content: message });
      history.push({ role: "assistant", content: text });
      return { text, usage };
    }

    const mapped: ToolCall[] = toolCalls.map((call) => ({
      id: call.id,
      name: call.function?.name,
      args: safeParse(call.function?.arguments),
    }));
    const results = await runToolLoop({ calls: mapped, executeTool, log });
    for (const r of results) {
      messages.push({
        role: "tool",
        tool_call_id: r.id,
        content: stringifyResult(r.ok ? r.result : { error: r.error }),
      });
    }
  }
  throw new Error("OpenAI-compatible tool loop exceeded 8 steps");
}

function safeParse(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string" || !value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function suggestPrompt({ settings, tools }: { settings: ExtensionSettings; tools: WebMcpTool[] }): Promise<string> {
  if (!tools?.length || settings.provider !== "gemini" || !settings.geminiApiKey) return "";
  const safeTools = capTools(tools);
  if (!safeTools.length) return "";
  const model = settings.geminiModel || "gemini-3.8-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const data = await modelFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": settings.geminiApiKey },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            {
              text: renderPrompt("suggestQuery", {
                persona: settings.persona,
                values: { tools: JSON.stringify(safeTools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))) },
              }),
            },
          ],
        },
      ],
    }),
  }).then((res) => json<GeminiResponse>(res));
  return data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("")?.trim() || "";
}

export async function sendPrompt({ settings, message, history, tools: rawTools, executeTool, log, systemExtra }: SendPromptArgs): Promise<ChatReply> {
  const provider = settings.provider;
  // The tool text sent with each request carries the month-resolution date.
  const tools = withToolDate(rawTools);
  if (provider === "gemini") {
    return geminiChat({ settings, message, history, tools, executeTool, log, systemExtra });
  }
  if (provider === "openai") {
    return openaiCompatibleChat({
      baseUrl: settings.openaiBaseUrl || "https://api.openai.com/v1",
      apiKey: settings.openaiApiKey,
      model: settings.openaiModel || "gpt-6-luna",
      message,
      history,
      tools,
      executeTool,
      log,
      systemExtra,
      persona: settings.persona,
    });
  }
  if (provider === "custom") {
    return openaiCompatibleChat({
      baseUrl: settings.customBaseUrl,
      apiKey: settings.customApiKey,
      model: settings.customModel || "gpt-6-luna",
      message,
      history,
      tools,
      executeTool,
      log,
      systemExtra,
      persona: settings.persona,
    });
  }
  throw new Error(`Unknown provider: ${provider}`);
}
