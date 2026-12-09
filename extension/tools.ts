// Unified tool list and routing for page tools and built-in tools (page read, web search, decision).

import { getKgraphTools, isKgraphTool } from "./darshan_kgraph/tools/index.ts";
import { capTools } from "./schema.ts";
import type { ExtensionSettings, WebMcpTool } from "./types.ts";
import { PAGE_READ_TOOL, isPageReadTool } from "./page-read.ts";
import { READ_VISIBLE_TOOL, HIGHLIGHT_TOOL, isPageViewTool } from "./page-highlight.ts";
import { getWebTools, isWebTool, executeWebTool } from "./web/registry.ts";
import { getDecisionTools, isDecisionTool, executeDecisionTool } from "./decision/index.ts";
import { getDictionaryTools, isDictionaryTool, executeDictionaryTool } from "./dictionary/index.ts";
import { getMathTools, isMathTool, executeMathTool } from "./math/index.ts";
import { getChatHistoryTools, isChatHistoryTool } from "./chat-history.ts";

const asBuiltin = (tool: WebMcpTool): WebMcpTool => ({ ...tool, source: "builtin" });

export function buildAgentTools({ pageTools = [], settings = {} as ExtensionSettings, canReadPage = false, hasOntology = false, hasPast = false, hasEarlierChat = false }: { pageTools?: WebMcpTool[]; settings?: ExtensionSettings; canReadPage?: boolean; hasOntology?: boolean; hasPast?: boolean; hasEarlierChat?: boolean } = {}): WebMcpTool[] {
  const page: WebMcpTool[] = (pageTools || []).map((t) => ({ ...t, source: "page" as const }));
  const builtIns = [
    ...(canReadPage ? [PAGE_READ_TOOL] : []),
    // In local mode highlighting is a sidebar action that never involves the model.
    ...(canReadPage && settings.highlightMode === "llm" ? [READ_VISIBLE_TOOL, HIGHLIGHT_TOOL] : []),
    ...getDictionaryTools(),
    ...getMathTools(),
    ...getWebTools(settings),
    ...getDecisionTools(settings),
    // Ontology tools only when the chat session has a saved ontology; past-session search only when other sessions exist.
    ...getKgraphTools({ hasOntology, hasPast }),
    // Earlier turns of this chat, only after a provider change left the model without them.
    ...getChatHistoryTools(hasEarlierChat),
  ].map(asBuiltin);
  return capTools([...page, ...builtIns]);
}

export function routeTool(name: string, frameId: number | null | undefined): "page" | "read" | "view" | "dictionary" | "math" | "web" | "decision" | "kgraph" | "history" {
  if (frameId !== null && frameId !== undefined) return "page";
  if (isPageReadTool(name)) return "read";
  if (isPageViewTool(name)) return "view";
  if (isDictionaryTool(name)) return "dictionary";
  if (isMathTool(name)) return "math";
  if (isWebTool(name)) return "web";
  if (isDecisionTool(name)) return "decision";
  if (isKgraphTool(name)) return "kgraph";
  if (isChatHistoryTool(name)) return "history";
  return "page";
}

export async function executeRouted({
  name,
  args,
  frameId,
  settings,
  runPage,
  runRead,
  runView,
  runWeb = executeWebTool,
  runDecision = executeDecisionTool,
  runDictionary = executeDictionaryTool,
  runMath = executeMathTool,
  runKgraph,
  runHistory,
  egress,
}: {
  name: string;
  args: Record<string, unknown>;
  frameId: number | null | undefined;
  settings: ExtensionSettings;
  runPage: (name: string, args: Record<string, unknown>, frameId: number) => Promise<unknown>;
  runRead?: (args: Record<string, unknown>) => Promise<unknown>;
  runView?: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  runWeb?: (name: string, args: Record<string, unknown>, settings: ExtensionSettings) => Promise<unknown>;
  runDecision?: (name: string, args: unknown, settings: ExtensionSettings) => Promise<unknown>;
  runDictionary?: (name: string, args: unknown, settings: ExtensionSettings) => Promise<unknown>;
  runMath?: (name: string, args: unknown) => Promise<unknown>;
  runKgraph?: (name: string, args: unknown) => Promise<unknown>;
  runHistory?: (args: unknown) => unknown;
  egress?: { run(name: string, args: Record<string, unknown>, execute: () => Promise<unknown>): Promise<unknown> };
}) {
  switch (routeTool(name, frameId)) {
    case "read":
      if (typeof runRead !== "function") throw new Error("Reading the page is not available.");
      return runRead(args ?? {});
    case "view":
      if (typeof runView !== "function") throw new Error("Reading or highlighting the page is not available.");
      return runView(name, args ?? {});
    case "dictionary":
      return runDictionary(name, args ?? {}, settings);
    case "math":
      return runMath(name, args ?? {});
    case "web": {
      const run = () => runWeb(name, args ?? {}, settings);
      return egress ? egress.run(name, args ?? {}, run) : run();
    }
    case "decision":
      return runDecision(name, args ?? {}, settings);
    case "kgraph":
      if (typeof runKgraph !== "function") throw new Error("The session ontology tools are not available.");
      return runKgraph(name, args ?? {});
    case "history":
      if (typeof runHistory !== "function") throw new Error("The chat history is not available.");
      return runHistory(args ?? {});
    case "page":
    default:
      return runPage(name, args ?? {}, frameId ?? 0);
  }
}
