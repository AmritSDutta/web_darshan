import { encryptString, decryptString } from "./crypto.js";

const SENSITIVE_KEYS = ["geminiApiKey", "openaiApiKey", "anthropicApiKey", "customApiKey"];

const DEFAULTS = {
  provider: "gemini",
  geminiApiKey: "",
  geminiModel: "gemini-2.5-flash",
  openaiApiKey: "",
  openaiBaseUrl: "https://api.openai.com/v1",
  openaiModel: "gpt-4o-mini",
  anthropicApiKey: "",
  anthropicModel: "claude-sonnet-4-5",
  ollamaBaseUrl: "http://127.0.0.1:11434",
  ollamaModel: "llama3.1",
  customBaseUrl: "",
  customApiKey: "",
  customModel: "gpt-4o-mini",
  suggestUserPrompt: true,
  confirmToolCalls: true,
  includeCrossOriginTools: false,
};

export const PROVIDERS = [
  { id: "gemini", label: "Google Gemini", needsKey: "geminiApiKey" },
  { id: "openai", label: "OpenAI", needsKey: "openaiApiKey" },
  { id: "anthropic", label: "Anthropic", needsKey: "anthropicApiKey" },
  { id: "ollama", label: "Ollama (local)", needsKey: null },
  { id: "custom", label: "OpenAI-compatible", needsKey: "customApiKey" },
];

export const GEMINI_TEXT_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash",
];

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
