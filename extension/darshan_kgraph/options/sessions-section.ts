// The Sessions tab: list saved sessions, pick one, build its ontology and learning path.
import { PROMPTS } from "../prompts.ts";
import { createKgraphRuntime, assertLanguageModelReady, providerLabel } from "../runtime-factory.ts";
import { createSessionStore, type SessionStore, type SessionSummary } from "../store/session-store.ts";
import { loadSettings } from "../../storage.ts";
import { consentMessage, loadConfirmed, needsConsent, saveConfirmed, withConsent } from "./consent.ts";
import { formatUsage, runStatusText, sessionRow } from "./format.ts";
import { optionsBus } from "./bus.ts";
import { RunController, type RunState } from "./run-controller.ts";

const READS_CHAT_KEY = "darshan_kgraph_path_reads_chat";
export const SESSIONS_CHANNEL = "darshan_sessions";

function must<T extends HTMLElement>(doc: Document, id: string): T {
  const node = doc.getElementById(id);
  if (!node) throw new Error(`Missing #${id} in options.html`);
  return node as T;
}

export function initSessionsSection(doc: Document): void {
  const list = must<HTMLUListElement>(doc, "sessionList");
  const empty = must(doc, "sessionsEmpty");
  const actions = must(doc, "sessionActions");
  const title = must(doc, "sessionSelectedTitle");
  const readsChat = must<HTMLInputElement>(doc, "pathReadsChat");
  const updateBtn = must<HTMLButtonElement>(doc, "runUpdateBtn");
  const cancelBtn = must<HTMLButtonElement>(doc, "runCancelBtn");
  const retryBtn = must<HTMLButtonElement>(doc, "runRetryBtn");
  const deleteBtn = must<HTMLButtonElement>(doc, "deleteSessionBtn");
  const status = must(doc, "runStatus");
  const notes = must(doc, "runNotes");
  const usageLine = must(doc, "runUsage");

  let storePromise: Promise<SessionStore> | null = null;
  const getStore = () => (storePromise ??= createSessionStore().catch((e) => ((storePromise = null), Promise.reject(e))));

  const controller = new RunController({
    store: {
      readSession: async (id) => (await getStore()).readSession(id),
      loadOntology: async (id) => (await getStore()).loadOntology(id),
      saveRun: async (id, patch) => (await getStore()).saveRun(id, patch),
    },
    createRuntime: async () => createKgraphRuntime(await loadSettings()),
    prompts: PROMPTS,
  });

  let sessions: SessionSummary[] = [];
  let ready = new Set<string>();
  let selectedId: string | null = null;
  let storedUsage: Awaited<ReturnType<SessionStore["loadUsage"]>> = null;
  let savedProblem = "";

  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(SESSIONS_CHANNEL) : null;

  function renderList() {
    list.replaceChildren();
    empty.hidden = sessions.length > 0;
    for (const summary of sessions) {
      const row = sessionRow(summary, ready.has(summary.sessionId));
      const li = doc.createElement("li");
      li.className = "session-item";
      li.tabIndex = 0;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(row.sessionId === selectedId));
      const name = doc.createElement("span");
      name.textContent = row.title; // plain text: titles come from the conversation
      const meta = doc.createElement("span");
      meta.className = "session-meta";
      meta.textContent = row.meta;
      li.append(name, meta);
      if (row.ready) {
        const badge = doc.createElement("span");
        badge.className = "session-badge";
        badge.textContent = "Ontology ready";
        li.append(badge);
      }
      const pick = () => void select(row.sessionId);
      li.addEventListener("click", pick);
      li.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick();
        }
      });
      list.append(li);
    }
  }

  function runForSelected(state: RunState): boolean {
    return state.sessionId !== null && state.sessionId === selectedId;
  }

  function renderRun() {
    const state = controller.getState();
    const running = controller.isRunning();
    const mine = runForSelected(state);
    actions.hidden = selectedId === null;
    const summary = sessions.find((s) => s.sessionId === selectedId);
    title.textContent = summary ? summary.title || "(no title)" : "";
    updateBtn.disabled = running;
    deleteBtn.disabled = false;
    cancelBtn.hidden = !running;
    retryBtn.hidden = !(mine && state.phase === "failed" && state.failedStep !== null);
    retryBtn.textContent = state.failedStep === "path" ? "Retry the learning path" : "Retry";

    if (running && !mine) {
      status.textContent = "A run for another session is in progress. Wait for it or cancel it from that session.";
    } else if (mine && state.phase !== "idle") {
      status.textContent = runStatusText(state);
    } else {
      status.textContent = savedProblem;
    }

    notes.replaceChildren();
    for (const note of mine ? state.notes : []) {
      const li = doc.createElement("li");
      li.textContent = note;
      notes.append(li);
    }
    const usage = mine && (state.usage.ontology || state.usage.path) ? state.usage : storedUsage;
    usageLine.textContent = usage
      ? `Tokens. Ontology, language model: ${formatUsage(usage.ontology)}. Learning path, language model: ${formatUsage(usage.path)}. Decision model: not used.`
      : "";
  }

  async function refresh() {
    try {
      const store = await getStore();
      [sessions, ready] = await Promise.all([store.listSessions(), store.listOntologyReady()]);
    } catch (error) {
      status.textContent = `Could not read saved sessions: ${error instanceof Error ? error.message : "storage error"}`;
      return;
    }
    if (selectedId && !sessions.some((s) => s.sessionId === selectedId)) {
      selectedId = null;
      storedUsage = null;
      optionsBus.setActive(null);
    }
    renderList();
    if (selectedId) await loadSelectedDetails();
    renderRun();
  }

  async function loadSelectedDetails() {
    if (!selectedId) return;
    const store = await getStore();
    storedUsage = await store.loadUsage(selectedId);
    const saved = await store.loadOntology(selectedId);
    savedProblem = saved && !saved.ok ? `The saved ontology is invalid and will not be replaced: ${saved.reason}` : "";
  }

  async function select(id: string) {
    selectedId = id;
    optionsBus.setActive(id);
    renderList();
    await loadSelectedDetails();
    renderRun();
  }

  async function run(from: "ontology" | "path") {
    if (!selectedId) return;
    const id = selectedId;
    let settings;
    try {
      settings = await loadSettings();
      assertLanguageModelReady(settings);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "The language model is not set up.";
      return;
    }
    const area = chrome.storage.local;
    const confirmed = await loadConfirmed(area);
    if (needsConsent(settings.provider, confirmed)) {
      if (!window.confirm(consentMessage(providerLabel(settings)))) return;
      await saveConfirmed(area, withConsent(settings.provider, confirmed));
    }
    await area.set({ [READS_CHAT_KEY]: readsChat.checked });
    await controller.start(id, { readChat: readsChat.checked, from });
    await refresh();
    optionsBus.notifyResults(id);
  }

  controller.subscribe((state) => {
    renderRun();
    optionsBus.publishRun(state);
  });
  optionsBus.setRunner((from) => run(from));
  updateBtn.addEventListener("click", () => void run("ontology"));
  retryBtn.addEventListener("click", () => void run(controller.getState().failedStep === "path" ? "path" : "ontology"));
  cancelBtn.addEventListener("click", () => controller.cancel());
  deleteBtn.addEventListener("click", async () => {
    if (!selectedId || !window.confirm("Delete this session, its ontology and learning path? This cannot be undone.")) return;
    const id = selectedId;
    if (controller.isRunning() && controller.getState().sessionId === id) controller.cancel();
    try {
      await (await getStore()).deleteSession(id);
      channel?.postMessage("changed");
    } catch (error) {
      status.textContent = `Could not delete: ${error instanceof Error ? error.message : "storage error"}`;
      return;
    }
    selectedId = null;
    storedUsage = null;
    savedProblem = "";
    optionsBus.setActive(null);
    await refresh();
  });

  // Keep the list current: when the page is shown again, when another page saves a turn, and at the end of a run.
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "visible") void refresh();
  });
  window.addEventListener("focus", () => void refresh());
  channel?.addEventListener("message", () => void refresh());
  // Closing the page cancels a run in progress.
  window.addEventListener("pagehide", () => controller.cancel());

  void chrome.storage.local.get(READS_CHAT_KEY).then((v) => {
    readsChat.checked = v[READS_CHAT_KEY] === true;
  });
  void refresh();
}
