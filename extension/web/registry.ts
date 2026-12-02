// Web research registry: single active provider, owner routing, per-turn budget.

import { module as tavily } from "./tavily.ts";
import { module as firecrawl } from "./firecrawl.ts";
import { module as tinyfish } from "./tinyfish.ts";
import { limitResult } from "./result.ts";
import type { WebIntegrationModule, WebToolArgs } from "./result.ts";
import type { ExtensionSettings, WebMcpTool } from "../types.ts";

type WebApiKey = "tavilyApiKey" | "firecrawlApiKey" | "tinyfishApiKey";

interface WebIntegrationEntry {
  id: string;
  label: string;
  apiKeyKey: WebApiKey;
  keyOptional?: boolean;
  module: WebIntegrationModule;
}

export const WEB_INTEGRATIONS: WebIntegrationEntry[] = [
  { id: "tavily", label: "Tavily", apiKeyKey: "tavilyApiKey", keyOptional: true, module: tavily },
  { id: "firecrawl", label: "Firecrawl", apiKeyKey: "firecrawlApiKey", module: firecrawl },
  { id: "tinyfish", label: "TinyFish", apiKeyKey: "tinyfishApiKey", module: tinyfish },
];

export const WEB_BUDGET = Object.freeze({ maxCalls: 10, maxChars: 60000 });
export const BUDGET_ERROR = "Built-in web tool budget exceeded for this turn.";

const OWNERS = new Map<string, WebIntegrationEntry>();
for (const integration of WEB_INTEGRATIONS) {
  for (const tool of integration.module.listTools({})) OWNERS.set(tool.name, integration);
}

export function activeWebIntegration(settings: Partial<ExtensionSettings> | undefined): WebIntegrationEntry | null {
  if (settings?.webSearchEnabled !== true) return null;
  const integration = WEB_INTEGRATIONS.find((item) => item.id === settings.webSearchProvider);
  if (!integration) return null;
  if (integration.keyOptional) return integration;
  return String(settings[integration.apiKeyKey] ?? "").trim() ? integration : null;
}

export function getWebTools(settings: Partial<ExtensionSettings> | undefined): WebMcpTool[] {
  const active = activeWebIntegration(settings);
  return active ? active.module.listTools(settings) : [];
}

export function isWebTool(name: string): boolean {
  return OWNERS.has(name);
}

let calls = 0;
let chars = 0;

export function resetWebToolBudget(): void {
  calls = 0;
  chars = 0;
}

export async function executeWebTool(name: string, args: WebToolArgs, settings: Partial<ExtensionSettings>): Promise<unknown> {
  const owner = OWNERS.get(name);
  if (!owner) throw new Error(`Unknown web tool: ${name}`);
  const active = activeWebIntegration(settings);
  if (!active || active.id !== owner.id) throw new Error(`${owner.label} is not the active web search provider.`);
  if (calls >= WEB_BUDGET.maxCalls || chars >= WEB_BUDGET.maxChars) throw new Error(BUDGET_ERROR);
  calls += 1;
  const result = limitResult(await active.module.execute(name, args ?? {}, settings));
  const size = JSON.stringify(result).length;
  if (chars + size > WEB_BUDGET.maxChars) {
    chars = WEB_BUDGET.maxChars;
    throw new Error(BUDGET_ERROR);
  }
  chars += size;
  return result;
}
