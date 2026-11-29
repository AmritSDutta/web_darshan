const DEFAULTS = {
  provider: "gemini",
  geminiApiKey: "",
  geminiModel: "gemini-2.5-flash",
  geminiLiveModel: "gemini-2.5-flash-native-audio-preview-12-2025",
  geminiVoice: "Puck",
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
  { id: "gemini", label: "Google Gemini", needsKey: "geminiApiKey", voice: true },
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

export const GEMINI_LIVE_MODELS = [
  "gemini-2.5-flash-native-audio-preview-12-2025",
  "gemini-2.0-flash-live-001",
  "gemini-live-2.5-flash-preview",
  "gemini-3.1-flash-live-preview",
];

export const GEMINI_VOICES = ["Puck", "Charon", "Kore", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"];

export async function loadSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...stored };
}

export async function saveSettings(patch) {
  await chrome.storage.local.set(patch);
}

export function providerReady(settings) {
  const provider = PROVIDERS.find((p) => p.id === settings.provider) || PROVIDERS[0];
  if (!provider.needsKey) return true;
  return Boolean(settings[provider.needsKey]);
}
