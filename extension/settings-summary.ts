// Compact summary of the three active selections (language model, web search, decision model) for the
// side panel, plus the helper that toggles the options page.

import { PROVIDERS } from "./storage.ts";
import type { ExtensionSettings } from "./types.ts";

export const SUMMARY_MAX_CHARS = 20;

const WEB_LABELS: Record<string, string> = { tavily: "Tavily", firecrawl: "Firecrawl", tinyfish: "TinyFish" };
const DECISION_LABELS: Record<string, string> = { jev: "Jev", gemini: "Gemini", openai: "OpenAI" };

export interface SettingsSummary {
  /** First 20 characters of the three lines joined, shown as fine print. */
  short: string;
  /** One line per selection, shown on hover. */
  lines: [string, string, string];
}

export function summarizeSettings(settings: Partial<ExtensionSettings>): SettingsSummary {
  const provider = PROVIDERS.find((p) => p.id === settings.provider) ?? PROVIDERS[0]!;
  const lmModel =
    provider.id === "gemini" ? settings.geminiModel : provider.id === "openai" ? settings.openaiModel : settings.customModel;
  const lm = `LM: ${provider.label.replace(/^Google /, "")} -> ${lmModel || "default"}`;

  const webProvider = settings.webSearchEnabled ? WEB_LABELS[String(settings.webSearchProvider)] : undefined;
  const web = webProvider ? `Web: ${webProvider} -> ${settings.maxWebResults ?? 5} results` : "Web: off";

  const decisionKey = String(settings.decisionProvider);
  const decisionProvider = DECISION_LABELS[decisionKey];
  const decisionModel =
    decisionKey === "jev" ? settings.jevDecisionModel : decisionKey === "gemini" ? settings.decisionGeminiModel : settings.decisionOpenaiModel;
  const decide = decisionProvider ? `Decide: ${decisionProvider} -> ${decisionModel || "default"}` : "Decide: off";

  const lines: [string, string, string] = [lm, web, decide];
  const joined = lines.join(" | ");
  const short = joined.length > SUMMARY_MAX_CHARS ? `${joined.slice(0, SUMMARY_MAX_CHARS)}…` : joined;
  return { short, lines };
}

export interface OptionsToggleEnv {
  runtime: {
    getURL(path: string): string;
    getContexts(filter: { contextTypes: string[]; documentUrls: string[] }): Promise<Array<{ tabId: number }>>;
    openOptionsPage(): Promise<void> | void;
  };
  tabs: { remove(tabId: number): Promise<void> | void };
}

/** Close any open options tabs and return how many were closed. */
export async function closeOptionsPages(env: Pick<OptionsToggleEnv, "runtime" | "tabs">): Promise<number> {
  const contexts = await env.runtime.getContexts({
    contextTypes: ["TAB"],
    documentUrls: [env.runtime.getURL("options.html")],
  });
  const open = contexts.filter((c) => typeof c.tabId === "number" && c.tabId >= 0);
  for (const context of open) await env.tabs.remove(context.tabId);
  return open.length;
}

/** Close the options tab when it is open, otherwise open it. Returns what happened. */
export async function toggleOptionsPage(env: OptionsToggleEnv): Promise<"opened" | "closed"> {
  if ((await closeOptionsPages(env)) > 0) return "closed";
  await env.runtime.openOptionsPage();
  return "opened";
}
