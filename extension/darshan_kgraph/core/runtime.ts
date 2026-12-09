import type { SearchHit, TokenUsage } from "./types.ts";

/** Several named questions about one state, each answered on the same scale, in one decision call. */
export interface RateRequest {
  /** The data every question is about. */
  state: string;
  /** Question name (lower-case letters, digits and "_") to its instructions. */
  questions: Record<string, string>;
  /** The scale, lowest first; an answer is its position, 1 to tiers.length (decimals allowed). */
  tiers: string[];
}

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
  /** The decision model, when one is set up. Rates several questions in one request; a missing name had no usable answer. */
  rate?(request: RateRequest, signal: AbortSignal): Promise<{ scores: Record<string, number>; usage?: TokenUsage }>;
  search?(query: string, signal: AbortSignal): Promise<SearchHit[]>;
  now(): number;
  makeId(): string;
}
