import { assertSecureBaseUrl } from "./utils.js";

const PING_PROMPT = "Respond with only the word OK to verify connection.";

function parseErrorResponse(res, text) {
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed.error?.message) return `${res.status} ${res.statusText}: ${parsed.error.message}`;
      if (parsed.message) return `${res.status} ${res.statusText}: ${parsed.message}`;
    } catch {}
  }
  return `${res.status} ${res.statusText}${text ? `: ${text.slice(0, 200)}` : ""}`;
}

export async function testProviderConnection({
  provider,
  apiKey = "",
  baseUrl = "",
  model = "",
}) {
  const startedAt = performance.now();
  let reply = "";

  if (provider === "gemini") {
    if (!apiKey) throw new Error("Missing Gemini API Key");
    const targetModel = model || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: PING_PROMPT }] }],
        generationConfig: { maxOutputTokens: 10 },
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(parseErrorResponse(res, errText));
    }
    const data = await res.json();
    reply = data.candidates?.[0]?.content?.parts?.[0]?.text || "OK";
  } else if (provider === "openai" || provider === "custom") {
    const defaultUrl = provider === "openai" ? "https://api.openai.com/v1" : "";
    const targetUrl = (baseUrl || defaultUrl).replace(/\/$/, "");
    if (!targetUrl) throw new Error("Missing Base URL");
    assertSecureBaseUrl(targetUrl);
    if (provider === "openai" && !apiKey) throw new Error("Missing OpenAI API Key");
    const targetModel = model || "gpt-4o-mini";
    const headers = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(`${targetUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: "user", content: PING_PROMPT }],
        max_tokens: 10,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(parseErrorResponse(res, errText));
    }
    const data = await res.json();
    reply = data.choices?.[0]?.message?.content || "OK";
  } else {
    throw new Error(`Unsupported provider: ${provider}`);
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  return {
    ok: true,
    latencyMs,
    reply: reply.trim().slice(0, 60) || "OK",
  };
}
