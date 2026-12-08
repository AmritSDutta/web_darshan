import type { StepUsage } from "../core/usage.ts";
import type { SessionSummary } from "../store/session-store.ts";

export interface SessionRow {
  sessionId: string;
  title: string;
  meta: string;
  ready: boolean;
}

export function sessionRow(summary: SessionSummary, ready: boolean, locale?: string): SessionRow {
  const turns = `${summary.turnCount} ${summary.turnCount === 1 ? "turn" : "turns"}`;
  const when = new Date(summary.updatedAt).toLocaleString(locale);
  return { sessionId: summary.sessionId, title: summary.title || "(no title)", meta: `${turns}, updated ${when}`, ready };
}

/** "3 calls, 120 in / 45 out" or "2 calls, not reported". Never an estimate. */
export function formatUsage(usage: StepUsage | undefined): string {
  if (!usage || usage.calls === 0) return "not used";
  const calls = `${usage.calls} ${usage.calls === 1 ? "call" : "calls"}`;
  return usage.tokens ? `${calls}, ${usage.tokens.input} in / ${usage.tokens.output} out tokens` : `${calls}, not reported`;
}
