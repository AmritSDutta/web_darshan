import { toOpenAITools, toAnthropicTools, toGeminiDeclarations, systemInstruction } from "./schema.js";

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
    const rest = String(encoded || "").replace(/^_/, "");
    const [framePart, ...nameParts] = rest.split("_");
    const frameId = parseInt(framePart, 10) || 0;
    const name = nameParts.join("_") || encoded;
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
  const model = settings.geminiModel || "gemini-2.5-flash";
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

  for (let step = 0; step < 8; step++) {
    const data = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...bodyBase, contents }),
    }).then(json);

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const functionCalls = parts.filter((p) => p.functionCall).map((p) => ({
      name: p.functionCall.name,
      args: p.functionCall.args || {},
    }));
    const text = parts.filter((p) => p.text).map((p) => p.text).join("\n").trim();

    if (!functionCalls.length) {
      if (!text) throw new Error("Gemini returned an empty response");
      log(`AI result: ${text}`);
      history.push({ role: "user", parts: [{ text: message }] });
      history.push({ role: "model", parts: parts.length ? parts : [{ text }] });
      return text;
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
  const url = `${baseUrl.replace(/\/$/, "")}/chat/completions`;
  const messages = [
    { role: "system", content: systemInstruction() },
    ...history,
    { role: "user", content: message },
  ];
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const openaiTools = toOpenAITools(tools);

  for (let step = 0; step < 8; step++) {
    const data = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages,
        tools: openaiTools.length ? openaiTools : undefined,
        tool_choice: openaiTools.length ? "auto" : undefined,
      }),
    }).then(json);

    const choice = data.choices?.[0]?.message;
    if (!choice) throw new Error("Empty chat completion");
    messages.push(choice);
    const toolCalls = choice.tool_calls || [];
    if (!toolCalls.length) {
      const text = (choice.content || "").trim();
      if (!text) throw new Error("Model returned no text");
      log(`AI result: ${text}`);
      history.push({ role: "user", content: message });
      history.push({ role: "assistant", content: text });
      return text;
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

async function anthropicChat({ settings, message, history, tools, executeTool, log }) {
  const url = "https://api.anthropic.com/v1/messages";
  const messages = [...history, { role: "user", content: message }];
  const bodyBase = {
    model: settings.anthropicModel || "claude-sonnet-4-5",
    max_tokens: 4096,
    system: systemInstruction(),
    tools: toAnthropicTools(tools),
  };

  for (let step = 0; step < 8; step++) {
    const data = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": settings.anthropicApiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({ ...bodyBase, messages }),
    }).then(json);

    const content = data.content || [];
    const toolUses = content.filter((b) => b.type === "tool_use");
    const text = content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    messages.push({ role: "assistant", content });

    if (!toolUses.length) {
      if (!text) throw new Error("Anthropic returned an empty response");
      log(`AI result: ${text}`);
      history.push({ role: "user", content: message });
      history.push({ role: "assistant", content });
      return text;
    }

    const results = await runToolLoop({
      calls: toolUses.map((t) => ({ id: t.id, name: t.name, args: t.input || {} })),
      executeTool,
      log,
    });
    messages.push({
      role: "user",
      content: results.map((r) => ({
        type: "tool_result",
        tool_use_id: r.id,
        content: stringifyResult(r.ok ? r.result : { error: r.error }),
        is_error: !r.ok,
      })),
    });
  }
  throw new Error("Anthropic tool loop exceeded 8 steps");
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
  const model = settings.geminiModel || "gemini-2.5-flash";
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
                JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))),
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
  if (provider === "anthropic") {
    return anthropicChat({ settings, message, history, tools, executeTool, log });
  }
  if (provider === "openai") {
    return openaiCompatibleChat({
      baseUrl: settings.openaiBaseUrl || "https://api.openai.com/v1",
      apiKey: settings.openaiApiKey,
      model: settings.openaiModel || "gpt-4o-mini",
      message,
      history,
      tools,
      executeTool,
      log,
    });
  }
  if (provider === "ollama") {
    return openaiCompatibleChat({
      baseUrl: `${(settings.ollamaBaseUrl || "http://127.0.0.1:11434").replace(/\/$/, "")}/v1`,
      apiKey: "ollama",
      model: settings.ollamaModel || "llama3.1",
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
      model: settings.customModel || "gpt-4o-mini",
      message,
      history,
      tools,
      executeTool,
      log,
    });
  }
  throw new Error(`Unknown provider: ${provider}`);
}
