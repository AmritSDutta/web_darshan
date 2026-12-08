export type ProviderId = "gemini" | "openai" | "custom";
export type WebSearchProvider = "none" | "tavily" | "firecrawl" | "tinyfish";
export type HighlightMode = "llm" | "local";
export type DecisionProvider = "none" | "jev" | "gemini" | "openai";

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  consequentialHint?: boolean;
  untrustedContentHint?: boolean;
}

export interface WebMcpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  frameId?: number;
  origin?: string;
  annotations?: ToolAnnotations;
  source?: "page" | "builtin";
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cachedTokens?: number;
}

export interface ExtensionSettings {
  provider: ProviderId;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
  customBaseUrl: string;
  customApiKey: string;
  customModel: string;
  suggestUserPrompt: boolean;
  confirmToolCalls: boolean;
  includeCrossOriginTools: boolean;
  theme: string;
  webSearchEnabled: boolean;
  webSearchProvider: WebSearchProvider;
  tavilyApiKey: string;
  firecrawlApiKey: string;
  tinyfishApiKey: string;
  maxWebResults: number;
  decisionProvider: DecisionProvider;
  jevApiKey: string;
  jevDecisionModel: string;
  decisionGeminiModel: string;
  decisionOpenaiModel: string;
  decisionAsTool: boolean;
  highlightMode: HighlightMode;
  saveConversations: boolean;
  /** Append the "Session Ontology Context" block to the system prompt when the chat session has an ontology. */
  kgraphOntologyContext: boolean;
  /** Who the prompts are written for: technologist (default), general or student. */
  persona: "technologist" | "general" | "student";
}

export interface ChatReply {
  text: string;
  usage?: TokenUsage | null;
}

export interface ChatPart {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
}

export interface ChatHistoryEntry {
  role?: string;
  content?: string;
  parts?: ChatPart[];
}

export interface SendPromptArgs {
  settings: ExtensionSettings;
  message: string;
  history: ChatHistoryEntry[];
  tools: WebMcpTool[];
  executeTool: (name: string, args: Record<string, unknown>, frameId: number | null) => Promise<unknown>;
  log: (text: string, meta?: Record<string, unknown>) => void;
  /** Extra system prompt lines (for example the Session Ontology Context). */
  systemExtra?: string[];
}

export interface FrameOrigins {
  byFrameId: Record<number, string>;
  origins: string[];
}

export interface ExecutionSafety {
  targetFrameId: number;
  targetOrigin: string;
  topOrigin: string | undefined;
  readOnly: boolean;
  needsApproval: boolean;
  expectReadOnly: boolean;
}
