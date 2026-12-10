// The Sessions tab: list saved sessions, pick one, build its ontology and learning path.
import { kgraphPrompts } from "../prompts.ts";
import { createKgraphRuntime, assertLanguageModelReady, providerLabel } from "../runtime-factory.ts";
import { activeWebIntegration } from "../../web/registry.ts";
import { deleteWithArchive } from "../archive/flow.ts";
import { announceArchiveChange, pageArchive } from "../archive/shared.ts";
import { MIN_SESSION_CHARS } from "../core/limits.ts";
import { buildTranscript } from "../core/ontology.ts";
import { gistFileName, gistMarkdown, runGistStep, type SessionGist } from "../core/gist.ts";
import { renderPrompt } from "../../prompts/index.ts";
import { createSessionStore, type SessionStore, type SessionSummary } from "../store/session-store.ts";
import { loadSettings } from "../../storage.ts";
import { consentMessage, loadConfirmed, needsConsent, saveConfirmed, searchConsentMessage, withConsent } from "./consent.ts";
import { groupSessions, nextSelection, renderUsage, runStatusText, sessionRow } from "./format.ts";
import { readPageRoot, TAB_HISTORY_KEY, EXTENSION_TABS_KEY } from "../page-root.ts";
import { optionsBus } from "./bus.ts";
import { confirmDialog } from "./confirm-dialog.ts";
import { RunController, type RunState } from "./run-controller.ts";
import { reclusterSessions } from "../clusters.ts";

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
  const renameInput = must<HTMLInputElement>(doc, "sessionRenameInput");
  const renameBtn = must<HTMLButtonElement>(doc, "sessionRenameBtn");
  const gistWriteBtn = must<HTMLButtonElement>(doc, "gistWriteBtn");
  const gistDownloadBtn = must<HTMLButtonElement>(doc, "gistDownloadBtn");
  const gistCopyBtn = must<HTMLButtonElement>(doc, "gistCopyBtn");
  const actionNote = must(doc, "sessionActionStatus");
  /** One short line for the result of Rename or Gist; hidden when empty so it takes no room. */
  const note = (text: string) => {
    actionNote.textContent = text;
    actionNote.hidden = text === "";
  };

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
    // Seeded: sessions start in the clusters they have, so numbers and colours mostly stay. Live sessions
    // first, then the archived ones within a time limit; the run reports done after both.
    recluster: async (signal) => reclusterSessions(await getStore(), pageArchive(), { fresh: false, signal }),
  });

  let sessions: SessionSummary[] = [];
  /** Root address of the web page the user is on ("" when none); decides the first group. */
  let pageRoot = "";
  let ready = new Set<string>();
  let selectedId: string | null = null;
  let selectedChars = 0;
  let storedUsage: Awaited<ReturnType<SessionStore["loadUsage"]>> = null;
  let savedProblem = "";
  /** The gist saved with the selected session, or null. */
  let storedGist: SessionGist | null = null;
  /** True while the model writes a gist: the selection and the other actions stay as they are. */
  let gistWorking = false;
  let gistAbort: AbortController | null = null;
  // Result of the last delete, kept until another session is picked.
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
    list.classList.toggle("sessions-locked", busy());
    const summary = sessions.find((s) => s.sessionId === selectedId);
    title.textContent = summary ? summary.title || "(no title)" : "";
    title.title = title.textContent;
    const tooShort = selectedId !== null && selectedChars < MIN_SESSION_CHARS;
    updateBtn.disabled = running || gistWorking || selectedId === null || tooShort;
    updateBtn.title = tooShort ? `Need at least ${MIN_SESSION_CHARS} characters across all turns (currently ${selectedChars}).` : "";
    deleteBtn.disabled = selectedId === null || gistWorking;
    renameInput.disabled = selectedId === null || deleting;
    renameBtn.disabled = selectedId === null || deleting || renameInput.value.trim() === "";
    // Gist writes once: with no gist only [Gist] works; with one only the download and copy buttons work.
    gistWriteBtn.disabled = selectedId === null || storedGist !== null || gistWorking || running || selectedChars === 0;
    gistWriteBtn.textContent = gistWorking ? "Writing…" : "Gist";
    gistDownloadBtn.disabled = storedGist === null || gistWorking;
    gistCopyBtn.disabled = storedGist === null || gistWorking;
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
      storedGist = null;
      note("");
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
    storedGist = await store.loadGist(selectedId).catch(() => null);
    selectedChars = session ? buildTranscript(session.sources).chars : 0;
    savedProblem = saved && !saved.ok ? `The saved ontology is invalid and will not be replaced: ${saved.reason}` : "";
  }

  /** True while an Update, Retry, Suggest questions or Delete runs: the selection stays as it is. */
  let deleting = false;
  const busy = () => controller.isRunning() || deleting || gistWorking;

  async function select(id: string) {
    const next = nextSelection(selectedId, id, busy());
    if (!next) return;
    if (next.selectedId === null) {
      // A second click on the selected session deselects it.
      selectedId = null;
      selectedChars = 0;
      storedUsage = null;
      storedGist = null;
      note("");
      savedProblem = "";
      notice = "";
      optionsBus.setActive(null);
      renderList();
      renderRun();
      return;
    }
    if (id !== selectedId) {
      renameInput.value = "";
      notice = "";
      note("");
    }
    selectedId = id;
    optionsBus.setActive(id);
    renderList();
    await loadSelectedDetails();
    renderRun();
  }

  /** Checks the language model settings and asks the one-time confirmations. Returns false to stop. */
  async function confirmProviders(withSearch: boolean, action?: string): Promise<boolean> {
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
      if (!(await confirmDialog({ title: "Send this conversation?", message: consentMessage(providerLabel(settings), action) }))) return false;
      confirmed = withConsent(settings.provider, confirmed);
      await saveConfirmed(area, confirmed);
    }
    const search = withSearch ? activeWebIntegration(settings) : null;
    if (search && needsConsent(`search:${search.id}`, confirmed)) {
      if (!(await confirmDialog({ title: "Search the web?", message: searchConsentMessage(search.label) }))) return false;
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
  // The Graph tab's session picker asks here, so this tab stays the one owner of the selection and its run lock.
  optionsBus.setSelector(async (id) => {
    if (busy() || id === selectedId || !sessions.some((s) => s.sessionId === id)) return false;
    await select(id);
    return true;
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
  /** Writes the gist of the selected session with the language model and saves it with the session. */
  async function writeGist() {
    if (!selectedId || storedGist || gistWorking) return;
    const id = selectedId;
    if (!(await confirmProviders(false, "Writing the gist"))) return;
    gistWorking = true;
    gistAbort = new AbortController();
    note("Writing the gist…");
    renderRun();
    try {
      const store = await getStore();
      const [session, settings] = await Promise.all([store.readSession(id), loadSettings()]);
      if (!session) throw new Error("The session was not found.");
      const { gist, truncated } = await runGistStep({
        sources: session.sources,
        turnCount: session.summary?.turnCount ?? 0,
        runtime: createKgraphRuntime(settings),
        prompt: renderPrompt("gist", { persona: settings.persona }),
        signal: gistAbort.signal,
      });
      if (!(await store.saveGist(gist))) throw new Error("Not saved: the session no longer exists.");
      note(truncated ? "Gist saved with the session (only the newest part of a long conversation was read)." : "Gist saved with the session.");
    } catch (error) {
      note(gistAbort?.signal.aborted ? "Cancelled. No gist was saved." : `No gist was saved: ${error instanceof Error ? error.message : "error"}`);
    } finally {
      gistWorking = false;
      gistAbort = null;
      if (selectedId === id) await loadSelectedDetails().catch(() => undefined);
      renderRun();
    }
  }
  async function renameSelected() {
    if (!selectedId || renameBtn.disabled) return;
    const id = selectedId;
    renameBtn.disabled = true;
    try {
      const name = await (await getStore()).renameSession(id, renameInput.value);
      if (name === null) {
        note("Could not rename: the name is empty or the session no longer exists.");
      } else {
        renameInput.value = "";
        channel?.postMessage("changed");
        await refresh();
        optionsBus.notifyResults(id);
        note(`Renamed to "${name}".`);
      }
    } catch (error) {
      note(`Could not rename: ${error instanceof Error ? error.message : "storage error"}`);
    }
    renderRun();
  }
  renameBtn.addEventListener("click", () => void renameSelected());
  renameInput.addEventListener("input", () => renderRun());
  renameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void renameSelected();
    }
  });
  gistWriteBtn.addEventListener("click", () => void writeGist());
  gistDownloadBtn.addEventListener("click", () => {
    const summary = sessions.find((s) => s.sessionId === selectedId);
    if (!storedGist) return;
    // A Markdown file made here from the saved gist: no model call, so it always works.
    const url = URL.createObjectURL(new Blob([gistMarkdown(storedGist, summary?.title ?? "")], { type: "text/markdown;charset=utf-8" }));
    const a = doc.createElement("a");
    a.href = url;
    a.download = gistFileName(storedGist.sessionId);
    doc.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    note("Gist downloaded.");
  });
  gistCopyBtn.addEventListener("click", async () => {
    if (!storedGist) return;
    try {
      await navigator.clipboard.writeText(storedGist.text);
      note("Gist copied to the clipboard.");
    } catch (error) {
      note(`Could not copy: ${error instanceof Error ? error.message : "the clipboard is not available"}`);
    }
  });
  updateBtn.addEventListener("click", () => void run("ontology"));
  retryBtn.addEventListener("click", () => void run(controller.getState().failedStep === "path" ? "path" : "ontology"));
  cancelBtn.addEventListener("click", () => controller.cancel());
  deleteBtn.addEventListener("click", async () => {
    if (!selectedId) return;
    if (!(await confirmDialog({ title: "Delete this session?", message: "Its conversation is removed. If it has an ontology, the ontology is kept in the archive (Archive tab) and can be searched later; it cannot be restored as a session.", confirmLabel: "Delete session", danger: true }))) return;
    const id = selectedId;
    if (controller.isRunning() && controller.getState().sessionId === id) controller.cancel();
    deleteBtn.disabled = true;
    deleting = true;
    list.classList.add("sessions-locked");
    status.textContent = "Deleting…";
    let result;
    try {
      result = await deleteWithArchive(id, { store: await getStore(), archive: pageArchive() });
      channel?.postMessage("changed");
      if (result.archived) announceArchiveChange();
    } catch (error) {
      deleting = false;
      list.classList.remove("sessions-locked");
      deleteBtn.disabled = false;
      status.textContent = `Could not delete: ${error instanceof Error ? error.message : "storage error"}`;
      return;
    }
    deleting = false;
    selectedId = null;
    storedUsage = null;
    storedGist = null;
    note("");
    savedProblem = "";
    optionsBus.setActive(null);
    await refresh();
    say(result.notice);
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
  window.addEventListener("pagehide", () => {
    controller.cancel();
    gistAbort?.abort();
  });

  void chrome.storage.local.get(READS_CHAT_KEY).then((v) => {
    readsChat.checked = v[READS_CHAT_KEY] === true;
  });
  void refresh();
}
