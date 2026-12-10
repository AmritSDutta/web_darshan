import { encryptString, decryptString } from "./crypto.ts";
import type { ExtensionSettings } from "./types.ts";

export const SENSITIVE_KEYS = [
  "geminiApiKey",
  "openaiApiKey",
  "customApiKey",
  "tavilyApiKey",
  "firecrawlApiKey",
  "tinyfishApiKey",
  "jevApiKey",
] as const;

export type SensitiveKey = (typeof SENSITIVE_KEYS)[number];

const SENSITIVE_KEY_SET = new Set<string>(SENSITIVE_KEYS);

export function isSensitiveKey(key: string): key is SensitiveKey {
  return SENSITIVE_KEY_SET.has(key);
}

export function selectedKeyNames(
  settings: Pick<ExtensionSettings, "provider" | "webSearchEnabled" | "webSearchProvider" | "decisionProvider">,
): Set<SensitiveKey> {
  const keys = new Set<SensitiveKey>();
  if (settings.provider === "gemini") keys.add("geminiApiKey");
  else if (settings.provider === "openai") keys.add("openaiApiKey");
  else if (settings.provider === "custom") keys.add("customApiKey");

  if (settings.webSearchEnabled) {
    if (settings.webSearchProvider === "tavily") keys.add("tavilyApiKey");
    else if (settings.webSearchProvider === "firecrawl") keys.add("firecrawlApiKey");
    else if (settings.webSearchProvider === "tinyfish") keys.add("tinyfishApiKey");
  }

  if (settings.decisionProvider === "jev") keys.add("jevApiKey");
  else if (settings.decisionProvider === "gemini") keys.add("geminiApiKey");
  else if (settings.decisionProvider === "openai") keys.add("openaiApiKey");

  return keys;
}

const DEFAULTS: ExtensionSettings = {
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
  highlightMode: "local",
  saveConversations: true,
  kgraphOntologyContext: true,
  persona: "technologist",
};

export const THEMES = [
  { id: "aurora", label: "🌈 Aurora" },
  { id: "ocean", label: "🌊 Ocean" },
  { id: "sunset", label: "🌸 Sunset" },
  { id: "haunted", label: "👻 Haunted" },
  { id: "light", label: "☀️ Light" },
  { id: "darshan", label: "🌿 Darshan" },
  { id: "dark", label: "🖤 Classic" },
] as const;

export const PROVIDERS = [
  { id: "gemini", label: "Google Gemini", needsKey: "geminiApiKey" },
  { id: "openai", label: "OpenAI", needsKey: "openaiApiKey" },
  { id: "custom", label: "OpenAI-compatible", needsKey: "customApiKey" },
] as const;

export const GEMINI_TEXT_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemma-4-31b-it",
  "gemma-4-26b-a4b-it",
] as const;

export const GEMINI_DECISION_MODELS = ["gemini-decision-1"] as const;
export const JEV_MODELS = ["jev-1.13", "jev-1.14", "jev-latest"] as const;

export async function loadSettings(options: { decrypt?: "selected" | "none" } = {}): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  const settings = { ...DEFAULTS, ...(stored as Partial<ExtensionSettings>) };
  const decryptMode = options.decrypt ?? "selected";
  const toDecrypt = decryptMode === "none" ? new Set<SensitiveKey>() : selectedKeyNames(settings);
  for (const key of SENSITIVE_KEYS) {
    const val = settings[key as keyof ExtensionSettings];
    if (toDecrypt.has(key) && typeof val === "string" && val) {
      (settings as Record<string, unknown>)[key] = await decryptString(val);
    } else {
      (settings as Record<string, unknown>)[key] = "";
    }
  }
  return settings;
}

export async function getConfiguredKeys(): Promise<Set<SensitiveKey>> {
  const stored = await chrome.storage.local.get([...SENSITIVE_KEYS]);
  const configured = new Set<SensitiveKey>();
  for (const key of SENSITIVE_KEYS) {
    const val = stored[key];
    if (typeof val === "string" && val.length > 0) configured.add(key);
  }
  return configured;
}

export async function loadKey(key: SensitiveKey): Promise<string> {
  const stored = await chrome.storage.local.get(key);
  const val = stored[key];
  return typeof val === "string" && val ? decryptString(val) : "";
}

export async function saveSettings(patch: Partial<ExtensionSettings>): Promise<void> {
  const toSave: Record<string, unknown> = { ...patch };
  for (const key of SENSITIVE_KEYS) {
    if (key in toSave && typeof toSave[key] === "string" && toSave[key]) {
      toSave[key] = await encryptString(toSave[key] as string);
    }
  }
  await chrome.storage.local.set(toSave);
}

export function providerReady(settings: ExtensionSettings): boolean {
  const provider = PROVIDERS.find((p) => p.id === settings.provider) || PROVIDERS[0]!;
  if (!provider.needsKey) return true;
  return Boolean(settings[provider.needsKey as keyof ExtensionSettings]);
}
