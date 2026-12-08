// Small shared state between the tabs of the options page: which session is active, when results
// change, and how the Graph tab asks the Sessions tab to run a step.
import type { RunState, RunStepName, StudyOptions } from "./run-controller.ts";

export type StudyRunner = (kind: "annotate" | "questions", options: StudyOptions) => Promise<void>;

type Listener<T> = (value: T) => void;

export interface OptionsBus {
  active(): string | null;
  setActive(id: string | null): void;
  onActive(cb: Listener<string | null>): void;
  notifyResults(sessionId: string): void;
  onResults(cb: Listener<string>): void;
  publishRun(state: RunState): void;
  onRun(cb: Listener<RunState>): void;
  lastRun(): RunState | null;
  setRunner(fn: (from: RunStepName) => Promise<void>): void;
  run(from: RunStepName): Promise<void>;
  setStudyRunner(fn: StudyRunner): void;
  runStudy(kind: "annotate" | "questions", options: StudyOptions): Promise<void>;
}

export function createBus(): OptionsBus {
  let activeId: string | null = null;
  let last: RunState | null = null;
  let runner: ((from: RunStepName) => Promise<void>) | null = null;
  let studyRunner: StudyRunner | null = null;
  const active = new Set<Listener<string | null>>();
  const results = new Set<Listener<string>>();
  const runs = new Set<Listener<RunState>>();
  return {
    active: () => activeId,
    setActive(id) {
      if (id === activeId) return;
      activeId = id;
      for (const cb of active) cb(id);
    },
    onActive: (cb) => void active.add(cb),
    notifyResults(id) {
      for (const cb of results) cb(id);
    },
    onResults: (cb) => void results.add(cb),
    publishRun(state) {
      last = state;
      for (const cb of runs) cb(state);
    },
    onRun: (cb) => void runs.add(cb),
    lastRun: () => last,
    setRunner(fn) {
      runner = fn;
    },
    async run(from) {
      await runner?.(from);
    },
    setStudyRunner(fn) {
      studyRunner = fn;
    },
    async runStudy(kind, options) {
      await studyRunner?.(kind, options);
    },
  };
}

export const optionsBus: OptionsBus = createBus();
