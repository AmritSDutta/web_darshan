// The Sessions tab: list saved sessions, pick one, build its ontology and learning path.
import { kgraphPrompts } from "../prompts.ts";
import { createKgraphRuntime, assertLanguageModelReady, providerLabel } from "../runtime-factory.ts";
import { activeWebIntegration } from "../../web/registry.ts";
import { sameSession } from "../core/root.ts";
import { deleteWithArchive } from "../archive/flow.ts";
import { announceArchiveChange, pageArchive } from "../archive/shared.ts";
import { MIN_SESSION_CHARS } from "../core/limits.ts";
import { buildTranscript } from "../core/ontology.ts";
import { createSessionStore, type SessionStore, type SessionSummary } from "../store/session-store.ts";
import { loadSettings } from "../../storage.ts";
import { consentMessage, loadConfirmed, needsConsent, saveConfirmed, searchConsentMessage, withConsent } from "./consent.ts";
import { groupSessions, renderUsage, runStatusText, sessionRow } from "./format.ts";
import { readPageRoot, TAB_HISTORY_KEY, EXTENSION_TABS_KEY } from "../page-root.ts";
import { exportFileName, MAX_IMPORT_BYTES, parseRecordFile, planImport, recordToJson } from "../store/record-file.ts";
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
  const list = must<HTMLElement>(doc, "sessionList");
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
  const exportBtn = must<HTMLButtonElement>(doc, "exportOntologyBtn");
  const importBtn = must<HTMLButtonElement>(doc, "importOntologyBtn");
  const importFile = must<HTMLInputElement>(doc, "importOntologyFile");

  let storePromise: Promise<SessionStore> | null = null;
  const getStore = () => (storePromise ??= createSessionStore().catch((e) => ((storePromise = null), Promise.reject(e))));

  const controller = new RunController({
    store: {
      readSession: async (id) => (await getStore()).readSession(id),
      loadOntology: async (id) => (await getStore()).loadOntology(id),
      loadStudy: async (id) => (await getStore()).loadStudy(id),
      saveRun: async (id, patch) => (await getStore()).saveRun(id, patch),
    },
    createRuntime: async () => createKgraphRuntime(await loadSettings()),
    // Rendered when a run starts: the persona from Settings and the current month.
    prompts: async () => kgraphPrompts((await loadSettings({ decrypt: "none" })).persona),
  });

  let sessions: SessionSummary[] = [];
  /** Root address of the web page the user is on ("" when none); decides the first group. */
  let pageRoot = "";
  let ready = new Set<string>();
  let selectedId: string | null = null;
  let selectedChars = 0;
  let storedUsage: Awaited<ReturnType<SessionStore["loadUsage"]>> = null;
  let savedProblem = "";
  // Result of the last Export or Import, kept until another session is picked.
  let notice = "";
  const say = (text: string) => {
    notice = text;
    status.textContent = text;
  };

  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(SESSIONS_CHANNEL) : null;

  function sessionItem(summary: SessionSummary, showRoot: boolean): HTMLLIElement {
    const row = sessionRow(summary, ready.has(summary.sessionId), undefined, showRoot);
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
    return li;
  }

  function group(id: string, title: string | null, items: SessionSummary[], showRoot: boolean, emptyText: string): HTMLElement[] {
    const ul = doc.createElement("ul");
    ul.className = "session-list";
    ul.setAttribute("role", "listbox");
    const out: HTMLElement[] = [];
    if (title) {
      const h = doc.createElement("h3");
      h.className = "session-group-title";
      h.id = `session-group-${id}`;
      h.textContent = title; // plain text: the root address comes from a page
      ul.setAttribute("aria-labelledby", h.id);
      out.push(h);
    } else {
      ul.setAttribute("aria-label", "Saved sessions");
    }
    for (const s of items) ul.append(sessionItem(s, showRoot));
    if (items.length === 0 && emptyText) {
      const p = doc.createElement("p");
      p.className = "field-hint";
      p.textContent = emptyText;
      out.push(p);
    } else out.push(ul);
    return out;
  }

  /** Sessions on the page the user is on come first, then all the others (built from IndexedDB only). */
  function renderList() {
    list.replaceChildren();
    empty.hidden = sessions.length > 0;
    if (sessions.length === 0) return;
    const { here, others } = groupSessions(sessions, pageRoot);
    if (here === null) {
      list.append(...group("all", null, others, true, ""));
      return;
    }
    list.append(...group("here", `Sessions on ${pageRoot}`, here, false, "No saved sessions on this site yet."));
    if (others.length) list.append(...group("others", "Other sessions", others, true, ""));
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
    const tooShort = selectedId !== null && selectedChars < MIN_SESSION_CHARS;
    updateBtn.disabled = running || tooShort;
    updateBtn.title = tooShort ? `Need at least ${MIN_SESSION_CHARS} characters across all turns (currently ${selectedChars}).` : "";
    deleteBtn.disabled = false;
    exportBtn.disabled = running || selectedId === null || !ready.has(selectedId);
    importBtn.disabled = running || selectedId === null;
    cancelBtn.hidden = !running;
    retryBtn.hidden = !(mine && state.phase === "failed" && state.failedStep !== null);
    retryBtn.textContent = state.failedStep === "path" ? "Retry the learning path" : "Retry";

    if (running && !mine) {
      status.textContent = "A run for another session is in progress. Wait for it or cancel it from that session.";
    } else if (mine && state.phase !== "idle") {
      status.textContent = runStatusText(state);
    } else if (savedProblem || notice) {
      status.textContent = savedProblem || notice;
    } else if (tooShort) {
      status.textContent = `Need at least ${MIN_SESSION_CHARS} characters across all turns to update or generate a graph (currently ${selectedChars}).`;
    } else {
      status.textContent = "";
    }

    notes.replaceChildren();
    for (const note of mine ? state.notes : []) {
      const li = doc.createElement("li");
      li.textContent = note;
      notes.append(li);
    }
    if (selectedId) renderUsage(usageLine, storedUsage);
    else usageLine.textContent = "";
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
      selectedChars = 0;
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
    const [usage, saved, session] = await Promise.all([
      store.loadUsage(selectedId),
      store.loadOntology(selectedId),
      store.readSession(selectedId),
    ]);
    storedUsage = usage;
    selectedChars = session ? buildTranscript(session.sources).chars : 0;
    savedProblem = saved && !saved.ok ? `The saved ontology is invalid and will not be replaced: ${saved.reason}` : "";
  }

  async function select(id: string) {
    if (id !== selectedId) notice = "";
    selectedId = id;
    optionsBus.setActive(id);
    renderList();
    await loadSelectedDetails();
    renderRun();
  }

  /** Checks the language model settings and asks the one-time confirmations. Returns false to stop. */
  async function confirmProviders(withSearch: boolean): Promise<boolean> {
    let settings;
    try {
      settings = await loadSettings();
      assertLanguageModelReady(settings);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "The language model is not set up.";
      return false;
    }
    const area = chrome.storage.local;
    let confirmed = await loadConfirmed(area);
    if (needsConsent(settings.provider, confirmed)) {
      if (!window.confirm(consentMessage(providerLabel(settings)))) return false;
      confirmed = withConsent(settings.provider, confirmed);
      await saveConfirmed(area, confirmed);
    }
    const search = withSearch ? activeWebIntegration(settings) : null;
    if (search && needsConsent(`search:${search.id}`, confirmed)) {
      if (!window.confirm(searchConsentMessage(search.label))) return false;
      await saveConfirmed(area, withConsent(`search:${search.id}`, confirmed));
    }
    return true;
  }

  async function run(from: "ontology" | "path") {
    if (!selectedId) return;
    const id = selectedId;
    if (!(await confirmProviders(false))) return;
    const area = chrome.storage.local;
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
  optionsBus.setStudyRunner(async (kind, options) => {
    const id = selectedId;
    if (!id) return;
    if (!(await confirmProviders(true))) return;
    await controller.startStudy(id, kind, options);
    await refresh();
    optionsBus.notifyResults(id);
  });
  updateBtn.addEventListener("click", () => void run("ontology"));
  retryBtn.addEventListener("click", () => void run(controller.getState().failedStep === "path" ? "path" : "ontology"));
  cancelBtn.addEventListener("click", () => controller.cancel());
  deleteBtn.addEventListener("click", async () => {
    if (!selectedId || !window.confirm("Delete this session? Its conversation is removed. If it has an ontology, the ontology is kept in the archive (Archive tab) and can be searched later; it cannot be restored as a session.")) return;
    const id = selectedId;
    if (controller.isRunning() && controller.getState().sessionId === id) controller.cancel();
    deleteBtn.disabled = true;
    status.textContent = "Deleting…";
    let result;
    try {
      result = await deleteWithArchive(id, { store: await getStore(), archive: pageArchive() });
      channel?.postMessage("changed");
      if (result.archived) announceArchiveChange();
    } catch (error) {
      deleteBtn.disabled = false;
      status.textContent = `Could not delete: ${error instanceof Error ? error.message : "storage error"}`;
      return;
    }
    selectedId = null;
    storedUsage = null;
    savedProblem = "";
    optionsBus.setActive(null);
    await refresh();
    say(result.notice);
  });

  exportBtn.addEventListener("click", async () => {
    if (!selectedId) return;
    try {
      const saved = await (await getStore()).loadOntology(selectedId);
      if (!saved) {
        say("This session has no ontology to export yet.");
        return;
      }
      if (!saved.ok) {
        say(`The saved ontology is invalid and cannot be exported: ${saved.reason}`);
        return;
      }
      const title = sessions.find((s) => s.sessionId === selectedId)?.title ?? "";
      const blob = new Blob([recordToJson(saved.record)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = doc.createElement("a");
      a.href = url;
      a.download = exportFileName(title);
      doc.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      say("Exported.");
    } catch (error) {
      say(`Could not export: ${error instanceof Error ? error.message : "error"}`);
    }
  });

  importBtn.addEventListener("click", () => {
    importFile.value = "";
    importFile.click();
  });

  importFile.addEventListener("change", async () => {
    const file = importFile.files?.[0];
    const id = selectedId;
    if (!file || !id) return;
    if (file.size > MAX_IMPORT_BYTES) {
      say("Not imported: the file is larger than 2 MB.");
      return;
    }
    const parsed = parseRecordFile(await file.text(), file.size);
    if (!parsed.ok) {
      say(`Not imported: ${parsed.reason}`);
      return;
    }
    const target = sessions.find((s) => s.sessionId === id);
    const targetRoot = target?.rootAddress ?? "";
    if (parsed.record.sessionId !== id || (parsed.record.rootAddress ?? "") !== targetRoot) {
      const source = sessions.find((s) => sameSession(s, parsed.record));
      const from = source ? `the session "${source.title || "(no title)"}"` : "another session";
      if (!window.confirm(`This file was exported from ${from}. Import it into the selected session "${target?.title || "(no title)"}"? Nothing already saved there is removed.`)) {
        say("Import cancelled.");
        return;
      }
    }
    try {
      const store = await getStore();
      const existing = await store.loadOntology(id);
      if (existing && !existing.ok) {
        say(`Not imported: the saved ontology of this session is invalid and is left as it is (${existing.reason}).`);
        return;
      }
      const plan = planImport(parsed.record, id, existing?.ok ? existing.record : null, targetRoot);
      if (!plan.ok) {
        say(`Not imported: ${plan.reason}`);
        return;
      }
      if (!(await store.saveRun(id, { record: plan.record }))) {
        say("Not imported: the session was deleted.");
        return;
      }
      say(`Imported: ${plan.addedTopics} new ${plan.addedTopics === 1 ? "topic" : "topics"} and ${plan.addedRelations} new ${plan.addedRelations === 1 ? "relation" : "relations"}. Nothing was removed.`);
      await refresh();
      optionsBus.notifyResults(id);
    } catch (error) {
      say(`Could not import: ${error instanceof Error ? error.message : "storage error"}`);
    }
  });

  async function refreshPageRoot() {
    const next = await readPageRoot(chrome.storage.session).catch(() => "");
    if (next === pageRoot) return;
    pageRoot = next;
    renderList();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && (TAB_HISTORY_KEY in changes || EXTENSION_TABS_KEY in changes)) void refreshPageRoot();
  });
  void refreshPageRoot();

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
