// Runs the two darshan_kgraph steps for one session from the options page. The page stays open for the
// run (closing it cancels), so the work does not depend on the service worker staying alive.
import { KgraphStepError } from "../core/errors.ts";
import { runOntologyStep } from "../core/ontology.ts";
import { runPathStep } from "../core/path.ts";
import { runQuestionsStep } from "../core/questions.ts";
import { buildProfile } from "../core/profile.ts";
import type { OntologyRecord, SessionMessage } from "../core/types.ts";
import type { KgraphRuntime } from "../core/runtime.ts";
import type { StepUsage } from "../core/usage.ts";
import type { SessionStore } from "../store/session-store.ts";

export type RunPhase = "idle" | "ontology" | "path" | "questions" | "done" | "failed" | "cancelled";
export type RunStepName = "ontology" | "path";

export interface RunState {
  phase: RunPhase;
  sessionId: string | null;
  /** The step that failed, which Retry starts from. */
  failedStep: RunStepName | null;
  message: string;
  notes: string[];
  usage: { ontology?: StepUsage; path?: StepUsage; pathDecision?: StepUsage; questions?: StepUsage };
}

export interface RunControllerDeps {
  store: Pick<SessionStore, "readSession" | "loadOntology" | "saveRun"> & Partial<Pick<SessionStore, "loadStudy">>;
  /** Builds the runtime from the saved settings. Throws KgraphStepError that names a missing setting. */
  createRuntime: () => Promise<KgraphRuntime>;
  /** The prompts, or a function that renders them when a run starts (persona and month are read then). */
  prompts: RunPrompts | (() => RunPrompts | Promise<RunPrompts>);
  /**
   * Runs seeded session clustering after a profile is written (see clusters.ts): the live sessions, then the
   * archived ones with a time limit; the run reports done after both. A failure never fails the run.
   */
  recluster?: (signal: AbortSignal) => Promise<unknown>;
}

export interface RunPrompts {
  ontology: string;
  learningPath: string;
  questions?: string;
}

export interface StudyOptions {
  /** Topics to write questions for (1 to 8). Absent: chosen by cProbeScore. */
  topicIds?: string[];
}

export interface StartOptions {
  /** The option "learning path also reads the chat". */
  readChat: boolean;
  /** "path" runs only the learning path step on the saved ontology. */
  from?: RunStepName;
}

const IDLE: RunState = { phase: "idle", sessionId: null, failedStep: null, message: "", notes: [], usage: {} };

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

function describe(error: unknown): string {
  if (error instanceof KgraphStepError) return error.message;
  return error instanceof Error ? error.message : "The run failed.";
}

export class RunController {
  private state: RunState = IDLE;
  private abort: AbortController | null = null;
  private listeners = new Set<(s: RunState) => void>();

  private deps: RunControllerDeps;

  constructor(deps: RunControllerDeps) {
    this.deps = deps;
  }

  getState(): RunState {
    return this.state;
  }

  subscribe(listener: (s: RunState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  isRunning(): boolean {
    return this.state.phase === "ontology" || this.state.phase === "path" || this.state.phase === "questions";
  }

  cancel(): void {
    this.abort?.abort();
  }

  /** Starts a run. Resolves when it ends. Ignored while another run is in progress. */
  async start(sessionId: string, { readChat, from = "ontology" }: StartOptions): Promise<RunState> {
    if (this.isRunning()) return this.state;
    const abort = new AbortController();
    this.abort = abort;
    const keep = { sessionId, notes: [] as string[], usage: {} as RunState["usage"] };
    this.set({ ...IDLE, ...keep, phase: from });
    try {
      // The conversation is read now, at the moment Update is pressed.
      const session = await this.deps.store.readSession(sessionId);
      if (!session) return this.set({ ...IDLE, ...keep, phase: "failed", failedStep: null, message: "Session not found." });
      const runtime = await this.deps.createRuntime();
      const prompts = await this.prompts();
      const saved = await this.deps.store.loadOntology(sessionId);
      if (saved && !saved.ok) {
        return this.set({ ...IDLE, ...keep, phase: "failed", failedStep: from, message: `The saved ontology is invalid and was not changed: ${saved.reason}` });
      }
      let record = saved?.ok ? saved.record : null;
      let ontologySaved = false;
      // The session profile is written at the end of each build, and also when the learning path step fails
      // after the ontology was rebuilt.
      const writeProfile = (latest: OntologyRecord) => this.saveProfile(sessionId, session.summary?.title ?? "", latest, session.sources.messages, runtime.now(), abort.signal);

      if (from === "ontology") {
        const step = await runOntologyStep({ sources: session.sources, existing: record, runtime, prompts, signal: abort.signal });
        if (step.status === "short") return this.set({ ...IDLE, ...keep, phase: "done", message: step.message });
        keep.notes.push(...step.notes);
        keep.usage.ontology = step.usage;
        // The ontology is saved as soon as its step succeeds, so a later path failure keeps it.
        if (!(await this.deps.store.saveRun(sessionId, { record: step.record, usage: { ontology: step.usage } }))) {
          return this.set({ ...IDLE, ...keep, phase: "done", message: "The session was deleted while the run was in progress, so the result was dropped." });
        }
        record = step.record;
        ontologySaved = true;
        this.set({ ...IDLE, ...keep, phase: "path" });
      } else if (!record) {
        throw new KgraphStepError("There is no ontology for this session yet. Analyze the session first.");
      }

      try {
        abort.signal.throwIfAborted();
        const path = await runPathStep({ record: record!, runtime, prompts, signal: abort.signal, readChat, sources: session.sources });
        keep.notes.push(...path.notes);
        keep.usage.path = path.usage;
        if (path.decisionUsage) keep.usage.pathDecision = path.decisionUsage;
        const stored = await this.deps.store.saveRun(sessionId, { record: path.record, usage: { path: path.usage, ...(path.decisionUsage ? { pathDecision: path.decisionUsage } : {}) } });
        if (stored) await writeProfile(path.record);
        return this.set({ ...IDLE, ...keep, phase: "done", message: stored ? "" : "The session was deleted while the run was in progress, so the result was dropped." });
      } catch (error) {
        if (abort.signal.aborted || isAbort(error)) throw error;
        if (ontologySaved) await writeProfile(record!);
        return this.set({ ...IDLE, ...keep, phase: "failed", failedStep: "path", message: describe(error) });
      }
    } catch (error) {
      if (abort.signal.aborted || isAbort(error)) return this.set({ ...IDLE, ...keep, phase: "cancelled", message: "Cancelled. Nothing was written for the step that was running." });
      return this.set({ ...IDLE, ...keep, phase: "failed", failedStep: this.state.phase === "path" ? "path" : "ontology", message: describe(error) });
    } finally {
      this.abort = null;
    }
  }

  /**
   * Saves the profile, then updates the session clusters (seeded). A failure here never fails the run: both are
   * derived data that the next build writes again.
   */
  private async saveProfile(sessionId: string, title: string, record: OntologyRecord, messages: SessionMessage[], now: number, signal: AbortSignal): Promise<void> {
    try {
      await this.deps.store.saveRun(sessionId, { profile: buildProfile({ sessionId, title, record, messages, now }) });
    } catch {
      return;
    }
    try {
      await this.deps.recluster?.(signal);
    } catch {
      /* clusters are derived data */
    }
  }

  /** Runs Suggest questions on the saved ontology. Same rules: one run at a time, saved under its own session, cancel writes nothing. */
  async startStudy(sessionId: string, kind: "questions", options: StudyOptions): Promise<RunState> {
    if (this.isRunning()) return this.state;
    const abort = new AbortController();
    this.abort = abort;
    const keep = { sessionId, notes: [] as string[], usage: {} as RunState["usage"] };
    this.set({ ...IDLE, ...keep, phase: kind });
    const dropped = "The session was deleted while the run was in progress, so the result was dropped.";
    try {
      const session = await this.deps.store.readSession(sessionId);
      if (!session) return this.set({ ...IDLE, ...keep, phase: "failed", message: "Session not found." });
      const saved = await this.deps.store.loadOntology(sessionId);
      if (!saved) throw new KgraphStepError("There is no ontology for this session yet. Analyze the session first.");
      if (!saved.ok) return this.set({ ...IDLE, ...keep, phase: "failed", message: `The saved ontology is invalid and was not changed: ${saved.reason}` });
      const runtime = await this.deps.createRuntime();
      const prompts = await this.prompts();
      const existing = (await this.deps.store.loadStudy?.(sessionId)) ?? null;
      const step = await runQuestionsStep({
        record: saved.record,
        topicIds: options.topicIds,
        existing,
        runtime,
        prompts: { questions: prompts.questions ?? "" },
        signal: abort.signal,
        // Reading links are always on; they need a web search provider in Settings.
        withLinks: true,
      });
      keep.notes.push(...step.notes);
      keep.usage.questions = step.usage;
      const ok = await this.deps.store.saveRun(sessionId, { study: step.study, usage: { questions: step.usage } });
      const count = step.study.questions.filter((q) => step.topicIds.includes(q.topicId)).length;
      return this.set({ ...IDLE, ...keep, phase: "done", message: ok ? `Wrote ${count} study ${count === 1 ? "question" : "questions"}.` : dropped });
    } catch (error) {
      if (abort.signal.aborted || isAbort(error)) return this.set({ ...IDLE, ...keep, phase: "cancelled", message: "Cancelled. Nothing was written." });
      return this.set({ ...IDLE, ...keep, phase: "failed", message: describe(error) });
    } finally {
      this.abort = null;
    }
  }

  private async prompts(): Promise<RunPrompts> {
    const p = this.deps.prompts;
    return typeof p === "function" ? await p() : p;
  }

  private set(next: RunState): RunState {
    this.state = next;
    for (const listener of this.listeners) listener(next);
    return next;
  }
}
