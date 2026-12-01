// Unified tool list and routing for page tools and built-in tools (page read, web search, decision).

import { capTools } from "./schema.js";
import { PAGE_READ_TOOL, isPageReadTool } from "./page-read.js";
import { getWebTools, isWebTool, executeWebTool } from "./web/registry.js";
import { getDecisionTools, isDecisionTool, executeDecisionTool } from "./decision/index.js";
import { getDictionaryTools, isDictionaryTool, executeDictionaryTool } from "./dictionary/index.js";
import { getMathTools, isMathTool, executeMathTool } from "./math/index.js";

const asBuiltin = (tool) => ({ ...tool, source: "builtin" });

export function buildAgentTools({ pageTools = [], settings = {}, canReadPage = false } = {}) {
  const page = (pageTools || []).map((t) => ({ ...t, source: "page" }));
  const builtIns = [
    ...(canReadPage ? [PAGE_READ_TOOL] : []),
    ...getDictionaryTools(),
    ...getMathTools(),
    ...getWebTools(settings),
    ...getDecisionTools(settings),
  ].map(asBuiltin);
  return capTools([...page, ...builtIns]);
}

export function routeTool(name, frameId) {
  if (frameId !== null && frameId !== undefined) return "page";
  if (isPageReadTool(name)) return "read";
  if (isDictionaryTool(name)) return "dictionary";
  if (isMathTool(name)) return "math";
  if (isWebTool(name)) return "web";
  if (isDecisionTool(name)) return "decision";
  return "page";
}

export async function executeRouted({
  name,
  args,
  frameId,
  settings,
  runPage,
  runRead,
  runWeb = executeWebTool,
  runDecision = executeDecisionTool,
  runDictionary = executeDictionaryTool,
  runMath = executeMathTool,
  egress,
}) {
  switch (routeTool(name, frameId)) {
    case "read":
      if (typeof runRead !== "function") throw new Error("Reading the page is not available.");
      return runRead(args ?? {});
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
    case "page":
    default:
      return runPage(name, args ?? {}, frameId ?? 0);
  }
}
