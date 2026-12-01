import { encryptString, decryptString } from "./crypto.js";

const SENSITIVE_KEYS = [
  "geminiApiKey",
  "openaiApiKey",
  "customApiKey",
  "tavilyApiKey",
  "firecrawlApiKey",
  "tinyfishApiKey",
  "jevApiKey",
];

const DEFAULTS = {
  provider: "gemini",
  geminiApiKey: "",
  geminiModel: "gemini-3.8-flash",
  openaiApiKey: "",
  openaiBaseUrl: "https://api.openai.com/v1",
  openaiModel: "gpt-6-luna",
  customBaseUrl: "",
  customApiKey: "",
  customModel: "gpt-6-luna",
  suggestUserPrompt: true,
  confirmToolCalls: true,
  includeCrossOriginTools: false,
  theme: "aurora",
  webSearchEnabled: false,
  webSearchProvider: "none",
  tavilyApiKey: "",
  firecrawlApiKey: "",
  tinyfishApiKey: "",
  maxWebResults: 5,
  decisionProvider: "none",
  jevApiKey: "",
  jevDecisionModel: "jev-1.14",
  decisionGeminiModel: "gemini-decision-1",
  decisionOpenaiModel: "gpt-6-luna",
  decisionAsTool: false,
};

export const THEMES = [
  { id: "aurora", label: "🌈 Aurora" },
  { id: "ocean", label: "🌊 Ocean" },
  { id: "sunset", label: "🌸 Sunset" },
  { id: "haunted", label: "🌫️ Haunted" },
  { id: "light", label: "☀️ Light" },
  { id: "dark", label: "🖤 Classic" },
];

export const PROVIDERS = [
  { id: "gemini", label: "Google Gemini", needsKey: "geminiApiKey" },
  { id: "openai", label: "OpenAI", needsKey: "openaiApiKey" },
  { id: "custom", label: "OpenAI-compatible", needsKey: "customApiKey" },
];

export const GEMINI_TEXT_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemma-4-31b-it",
  "gemma-4-26b-a4b-it",
];

export const GEMINI_DECISION_MODELS = ["gemini-decision-1"];
export const JEV_MODELS = ["jev-1.13", "jev-1.14", "jev-latest"];

export async function loadSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  const settings = { ...DEFAULTS, ...stored };
  for (const key of SENSITIVE_KEYS) {
    if (settings[key]) {
      settings[key] = await decryptString(settings[key]);
    }
  }
  return settings;
}

export async function saveSettings(patch) {
  const toSave = { ...patch };
  for (const key of SENSITIVE_KEYS) {
    if (key in toSave && toSave[key]) {
      toSave[key] = await encryptString(toSave[key]);
    }
  }
  await chrome.storage.local.set(toSave);
}

export function providerReady(settings) {
  const provider = PROVIDERS.find((p) => p.id === settings.provider) || PROVIDERS[0];
  if (!provider.needsKey) return true;
  return Boolean(settings[provider.needsKey]);
}
