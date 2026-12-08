import type { StepUsage } from "../core/usage.ts";
import type { SessionSummary } from "../store/session-store.ts";
import type { RunState } from "./run-controller.ts";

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

/** The one-line status of a run, shown on the Sessions and Graph tabs. */
export function runStatusText(state: RunState): string {
  if (state.phase === "ontology") return "Step 1 of 2: building the ontology…";
  if (state.phase === "path") return "Step 2 of 2: building the learning path…";
  if (state.phase === "annotate") return "Adding general-knowledge details…";
  if (state.phase === "questions") return "Writing study questions…";
  if (state.phase === "done") return state.message || "Done.";
  if (state.phase === "failed" || state.phase === "cancelled") return state.message;
  return "";
}

/** The token line of the Graph header: what the saved runs reported, never an estimate. */
export function usageLine(usage: { ontology?: StepUsage; path?: StepUsage; annotate?: StepUsage; questions?: StepUsage } | null): string {
  if (!usage || (!usage.ontology && !usage.path && !usage.annotate && !usage.questions)) return "Tokens: no run recorded for this session yet.";
  const parts = [`Ontology: ${formatUsage(usage.ontology)}`, `Learning path: ${formatUsage(usage.path)}`];
  if (usage.annotate) parts.push(`Annotate: ${formatUsage(usage.annotate)}`);
  if (usage.questions) parts.push(`Questions: ${formatUsage(usage.questions)}`);
  return `Tokens. ${parts.join(". ")}.`;
}
