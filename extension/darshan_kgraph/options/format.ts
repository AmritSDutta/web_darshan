import type { StepUsage } from "../core/usage.ts";
import type { SessionSummary } from "../store/session-store.ts";
import type { RunState } from "./run-controller.ts";

export interface SessionRow {
  sessionId: string;
  title: string;
  meta: string;
  ready: boolean;
}

export function sessionRow(summary: SessionSummary, ready: boolean, locale?: string, showRoot = true): SessionRow {
  const turns = `${summary.turnCount} ${summary.turnCount === 1 ? "turn" : "turns"}`;
  const when = new Date(summary.updatedAt).toLocaleString(locale);
  const root = showRoot && summary.rootAddress ? `${summary.rootAddress}, ` : "";
  return { sessionId: summary.sessionId, title: summary.title || "(no title)", meta: `${root}${turns}, updated ${when}`, ready };
}

/**
 * What the Graph tab's session picker offers: sessions that have a saved ontology, other than the active one, in
 * the order given (newest first), each with a label that is unique in the list (a repeated title gets the date,
 * then a number) so a label always names one session.
 */
export function pickerChoices(sessions: SessionSummary[], ready: ReadonlySet<string>, activeId: string | null, locale?: string): { id: string; label: string }[] {
  const eligible = sessions.filter((s) => ready.has(s.sessionId) && s.sessionId !== activeId);
  const titles = new Map<string, number>();
  for (const s of eligible) titles.set(s.title || "(no title)", (titles.get(s.title || "(no title)") ?? 0) + 1);
  const used = new Set<string>();
  return eligible.map((s) => {
    const title = s.title || "(no title)";
    let label = (titles.get(title) ?? 0) > 1 ? `${title} (${new Date(s.updatedAt).toLocaleDateString(locale)})` : title;
    for (let n = 2; used.has(label); n++) label = `${title} #${n}`;
    used.add(label);
    return { id: s.sessionId, label };
  });
}

/**
 * The Sessions tab's groups: first the sessions saved on the page the user is on (same root address), then all
 * the others, including those with no root address. With no current root address there is one group.
 * Order inside each group is kept (newest first).
 */
export function groupSessions<T extends { rootAddress?: string }>(sessions: T[], currentRoot: string): { here: T[] | null; others: T[] } {
  if (!currentRoot) return { here: null, others: sessions };
  return { here: sessions.filter((s) => (s.rootAddress ?? "") === currentRoot), others: sessions.filter((s) => (s.rootAddress ?? "") !== currentRoot) };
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
  if (state.phase === "questions") return "Writing study questions…";
  if (state.phase === "done") return state.message || "Done.";
  if (state.phase === "failed" || state.phase === "cancelled") return state.message;
  return "";
}

export interface UsageStepView {
  step: string;
  calls: number;
  /** null when the provider reported no usage. */
  input: number | null;
  output: number | null;
}

const USAGE_STEPS = [
  ["ontology", "Ontology"],
  ["path", "Learning path"],
  ["pathDecision", "Cohesion check"],
  ["questions", "Questions"],
] as const;

export const NO_RUN_TEXT = "Tokens: no run recorded for this session yet.";

/** The steps shown in the usage line. Annotate usage from earlier builds is not shown. */
export function usageSteps(usage: Partial<Record<"ontology" | "path" | "pathDecision" | "questions", StepUsage>> | null): UsageStepView[] {
  const out: UsageStepView[] = [];
  for (const [key, step] of USAGE_STEPS) {
    const u = usage?.[key];
    if (!u || u.calls === 0) continue;
    out.push({ step, calls: u.calls, input: u.tokens ? u.tokens.input : null, output: u.tokens ? u.tokens.output : null });
  }
  return out;
}

const calls = (n: number) => `${n} ${n === 1 ? "call" : "calls"}`;

/** Plain-text form: "Tokens · Ontology 1 call ↑864 ↓2348 · …". The DOM form colours the arrows. */
export function usageLine(usage: Partial<Record<"ontology" | "path" | "pathDecision" | "questions", StepUsage>> | null): string {
  const steps = usageSteps(usage);
  if (steps.length === 0) return NO_RUN_TEXT;
  return ["Tokens", ...steps.map((s) => (s.input === null ? `${s.step} ${calls(s.calls)}, not reported` : `${s.step} ${calls(s.calls)} ↑${s.input} ↓${s.output}`))].join(" · ");
}

/** Draws the usage line into `el`: arrows are coloured, named for screen readers, and numbers are plain text. */
export function renderUsage(el: HTMLElement, usage: Partial<Record<"ontology" | "path" | "pathDecision" | "questions", StepUsage>> | null): void {
  const doc = el.ownerDocument;
  el.replaceChildren();
  const steps = usageSteps(usage);
  if (steps.length === 0) {
    el.textContent = NO_RUN_TEXT;
    return;
  }
  const span = (cls: string, text: string, label?: string) => {
    const s = doc.createElement("span");
    s.className = cls;
    s.textContent = text;
    if (label) {
      s.setAttribute("role", "img");
      s.setAttribute("aria-label", label);
      s.title = label;
    }
    return s;
  };
  el.append(span("kg-tok-label", "Tokens"));
  for (const s of steps) {
    el.append(span("kg-tok-sep", " · "));
    const item = span("kg-tok-step", `${s.step} ${calls(s.calls)}`);
    if (s.input === null) item.append(doc.createTextNode(", not reported"));
    else item.append(doc.createTextNode(" "), span("kg-tok-in", "↑", "input tokens"), doc.createTextNode(String(s.input)), doc.createTextNode(" "), span("kg-tok-out", "↓", "output tokens"), doc.createTextNode(String(s.output)));
    el.append(item);
  }
}

/**
 * What a click (or Enter or Space) on a session row does: select it, deselect it when it is already selected, or
 * nothing while an action runs, so the selection cannot change in the middle of a run or a delete.
 */
export function nextSelection(current: string | null, clicked: string, busy: boolean): { selectedId: string | null } | null {
  if (busy) return null;
  return { selectedId: clicked === current ? null : clicked };
}
