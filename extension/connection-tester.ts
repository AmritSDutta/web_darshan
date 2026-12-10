import { assertSecureBaseUrl } from "./utils.ts";
import { modelFetch } from "./model-fetch.ts";
import type { ExtensionSettings } from "./types.ts";
import { activeWebIntegration } from "./web/registry.ts";
import { decide, decisionReady } from "./decision/index.ts";

import { renderPrompt } from "./prompts/index.ts";

/** The ping (extension/prompts/connection-ping.md) for the chosen persona, at month resolution. */
export const pingPrompt = (persona?: unknown) => renderPrompt("connectionPing", { persona });

function parseErrorResponse(res: Response, text: string): string {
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
  persona,
}: { provider: string; apiKey?: string; baseUrl?: string; model?: string; persona?: unknown }) {
  const startedAt = performance.now();
  const PING_PROMPT = pingPrompt(persona);
  let reply = "";

  if (provider === "gemini") {
    if (!apiKey) throw new Error("Missing Gemini API Key");
    const targetModel = model || "gemini-3.8-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent`;
    const res = await modelFetch(url, {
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
    const targetModel = model || "gpt-6-luna";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const sendProbe = (limitKey: "max_tokens" | "max_completion_tokens") =>
      modelFetch(`${targetUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: targetModel,
          messages: [{ role: "user", content: PING_PROMPT }],
          [limitKey]: 10,
        }),
      });
    let res = await sendProbe(provider === "openai" ? "max_completion_tokens" : "max_tokens");
    if (res.status === 400) {
      const errText = await res.text().catch(() => "");
      if (provider !== "openai" && errText.includes("max_completion_tokens")) {
        res = await sendProbe("max_completion_tokens");
      } else if (provider === "openai" && errText.includes("max_tokens")) {
        res = await sendProbe("max_tokens");
      } else {
        throw new Error(parseErrorResponse(res, errText));
      }
    }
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

async function assertHostAccessIfRestricted(originPattern: string): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.permissions?.contains) return;
  try {
    const ok = await chrome.permissions.contains({ origins: [originPattern] });
    if (!ok) {
      throw new Error(`Site access for ${originPattern} is withheld by Chrome (check chrome://extensions -> Site access).`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("Site access")) throw err;
  }
}

export async function testWebConnection(settings: ExtensionSettings): Promise<{ ok: boolean; latencyMs: number; detail: string }> {
  const active = activeWebIntegration({ ...settings, webSearchEnabled: true });
  if (!active) return { ok: false, latencyMs: 0, detail: "No web provider with a key is selected." };
  return active.module.testConnection(settings);
}

export async function testDecisionConnection(settings: ExtensionSettings): Promise<{ ok: boolean; latencyMs: number; detail: string }> {
  if (!decisionReady(settings)) return { ok: false, latencyMs: 0, detail: "Decision provider or key is missing." };
  if (settings.decisionProvider === "jev") {
    await assertHostAccessIfRestricted("https://api.typesafe.ai/*");
  }
  const result = await decide({
    settings,
    state: "A clear daytime sky, seen by human eyes.",
    question: { type: "yes_no", instructions: "Does a clear sky appear blue to human eyes mostly?" },
  });
  return { ok: true, latencyMs: result.latencyMs, detail: `answered ${result.value}` };
}
