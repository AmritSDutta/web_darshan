import type { TokenUsage } from "./types.ts";

export interface StepUsage {
  calls: number;
  /** null when no call reported usage ("not reported"). */
  tokens: { input: number; output: number; total: number } | null;
}

/** Sums what providers report. It never estimates a missing number. */
export class UsageTracker {
  private calls = 0;
  private tokens: StepUsage["tokens"] = null;

  add(usage: TokenUsage | undefined): void {
    this.calls += 1;
    if (!usage) return;
    const input = usage.inputTokens;
    const output = usage.outputTokens;
    const total = usage.totalTokens;
    if (input === undefined && output === undefined && total === undefined) return;
    const t = (this.tokens ??= { input: 0, output: 0, total: 0 });
    t.input += input ?? 0;
    t.output += output ?? 0;
    t.total += total ?? (input ?? 0) + (output ?? 0);
  }

  snapshot(): StepUsage {
    return { calls: this.calls, tokens: this.tokens ? { ...this.tokens } : null };
  }
}
