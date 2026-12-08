import type { SearchHit, TokenUsage, TypedAnswer, TypedQuestion } from "./types.ts";

export interface GenerateRequest {
  system: string;
  prompt: string;
  signal: AbortSignal;
}

export interface GenerateResult {
  text: string;
  /** Leave undefined when the provider reports no usage. The core never estimates. */
  usage?: TokenUsage;
}

/**
 * The only host contract of the core. The host builds it from its settings; the core never
 * reads keys, storage or the clock by itself.
 */
export interface KgraphRuntime {
  generate(request: GenerateRequest): Promise<GenerateResult>;
  decide?(question: TypedQuestion, signal: AbortSignal): Promise<{ answer: TypedAnswer; usage?: TokenUsage }>;
  search?(query: string, signal: AbortSignal): Promise<SearchHit[]>;
  now(): number;
  makeId(): string;
}
