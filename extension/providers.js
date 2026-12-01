import { toOpenAITools, toGeminiDeclarations, capTools, systemInstruction } from "./schema.js";
import { assertSecureBaseUrl } from "./utils.js";

function json(res) {
  if (!res.ok) {
    return res.text().then((text) => {
      throw new Error(`${res.status} ${res.statusText}${text ? `: ${text.slice(0, 400)}` : ""}`);
    });
  }
  return res.json();
}

// A page can return a result of any size. Past this many characters the model
// receives a truncated copy, so one call cannot run up the whole token bill.
const MAX_RESULT_CHARS = 32000;

function stringifyResult(value) {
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
export function cappedResult(value) {
  const text = stringifyResult(value);
  return text.length > MAX_RESULT_CHARS ? text : value;
}

async function runToolLoop({ calls, executeTool, log }) {
  const responses = [];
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
      log(`Error executing tool "${name}": ${error.message}`);
      responses.push({ ...call, ok: false, error: error.message });
    }
  }
  return responses;
}

async function geminiChat({ settings, message, history, tools, executeTool, log }) {
  const model = settings.geminiModel || "gemini-3.8-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  // The key travels in a header rather than the URL query, where it could be
  // picked up by logs and diagnostics.
  const headers = { "Content-Type": "application/json", "x-goog-api-key": settings.geminiApiKey };
  const contents = [
    ...history,
    { role: "user", parts: [{ text: message }] },
  ];
  const bodyBase = {
    systemInstruction: { parts: [{ text: systemInstruction() }] },
    tools: [{ functionDeclarations: toGeminiDeclarations(tools) }],
  };

  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalCachedTokens = 0;

  for (let step = 0; step < 8; step++) {
    const data = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...bodyBase, contents }),
    }).then(json);

    const meta = data.usageMetadata;
    if (meta) {
      const prompt = meta.promptTokenCount ?? meta.prompt_token_count ?? 0;
      const completion = meta.candidatesTokenCount ?? meta.candidates_token_count ?? 0;
      const cached = meta.cachedContentTokenCount ?? meta.cached_content_token_count ?? 0;
      totalPromptTokens = prompt;
      totalCompletionTokens += completion;
      if (cached > 0) totalCachedTokens = Math.max(totalCachedTokens, cached);
    }

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const functionCalls = parts.filter((p) => p.functionCall).map((p) => ({
      name: p.functionCall.name,
      args: p.functionCall.args || {},
    }));
    const text = parts.filter((p) => p.text).map((p) => p.text).join("\n").trim();

    if (!functionCalls.length) {
      if (!text) throw new Error("Gemini returned an empty response");
      const usage = (totalPromptTokens > 0 || totalCompletionTokens > 0) ? {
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
          name: r.name,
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
}) {
  assertSecureBaseUrl(baseUrl);
  const url = `${baseUrl.replace(/\/$/, "")}/chat/completions`;
  const messages = [
    { role: "system", content: systemInstruction() },
    ...history,
    { role: "user", content: message },
  ];
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const openaiTools = toOpenAITools(tools);

  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalCachedTokens = 0;
  let forceReasoningNone = false;

  for (let step = 0; step < 8; step++) {
    const post = (withReasoningNone) =>
      fetch(url, {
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
    const data = await json(res);

    const raw = data.usage;
    if (raw) {
      const prompt = raw.prompt_tokens ?? 0;
      const completion = raw.completion_tokens ?? 0;
      const cached = raw.prompt_tokens_details?.cached_tokens ?? raw.cached_tokens ?? 0;
      totalPromptTokens = prompt;
      totalCompletionTokens += completion;
      if (cached > 0) totalCachedTokens = Math.max(totalCachedTokens, cached);
    }

    const choice = data.choices?.[0]?.message;
    if (!choice) throw new Error("Empty chat completion");
    messages.push(choice);
    const toolCalls = choice.tool_calls || [];
    if (!toolCalls.length) {
      const text = (choice.content || "").trim();
      if (!text) throw new Error("Model returned no text");
      const usage = (totalPromptTokens > 0 || totalCompletionTokens > 0) ? {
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

    const mapped = toolCalls.map((tc) => ({
      id: tc.id,
      name: tc.function?.name,
      args: safeParse(tc.function?.arguments),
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

function safeParse(value) {
  if (value == null || value === "") return {};
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export async function suggestPrompt({ settings, tools }) {
  if (!tools?.length || settings.provider !== "gemini" || !settings.geminiApiKey) return "";
  const safeTools = capTools(tools);
  if (!safeTools.length) return "";
  const model = settings.geminiModel || "gemini-3.8-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const data = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": settings.geminiApiKey },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            {
              text: [
                "Generate one natural user query that would use a range of the tools below, ideally chaining them.",
                "Output the query text only.",
                JSON.stringify(safeTools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))),
              ].join("\n"),
            },
          ],
        },
      ],
    }),
  }).then(json);
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("")?.trim() || "";
}

export async function sendPrompt({ settings, message, history, tools, executeTool, log }) {
  const provider = settings.provider;
  if (provider === "gemini") {
    return geminiChat({ settings, message, history, tools, executeTool, log });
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
    });
  }
  throw new Error(`Unknown provider: ${provider}`);
}
