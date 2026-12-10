// The Archive tab: count, list, Export (Download) and Import of the archive of deleted sessions.
import { ARCHIVE_CHANNEL, announceArchiveChange, pageArchive } from "../archive/shared.ts";
import { exportFileName, MAX_ARCHIVE_IMPORT_BYTES, type ImportOutcome } from "../archive/store.ts";
import { nextTabIndex } from "./page-tabs.ts";
import { confirmDialog } from "./confirm-dialog.ts";

function must<T extends HTMLElement>(doc: Document, id: string): T {
  const node = doc.getElementById(id);
  if (!node) throw new Error(`Missing #${id} in options.html`);
  return node as T;
}

const OUTCOME_TEXT: Record<ImportOutcome, string> = {
  added: "added",
  kept: "kept (the archive already holds this session; the imported copy was discarded)",
};

/** Decodes a picked file as UTF-8, refusing invalid bytes. */
export function decodeUtf8(bytes: ArrayBuffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function initArchiveSection(doc: Document): void {
  const archive = pageArchive();
  const count = must(doc, "archiveCount");
  const list = must<HTMLUListElement>(doc, "archiveList");
  const exportBtn = must<HTMLButtonElement>(doc, "archiveExportBtn");
  const exportStatus = must(doc, "archiveExportStatus");
  const importBtn = must<HTMLButtonElement>(doc, "archiveImportBtn");
  const importFile = must<HTMLInputElement>(doc, "archiveImportFile");
  const importStatus = must(doc, "archiveImportStatus");
  const results = must<HTMLUListElement>(doc, "archiveImportResults");
  const deleteBtn = must<HTMLButtonElement>(doc, "archiveDeleteBtn");
  const deleteStatus = must(doc, "archiveDeleteStatus");
  const tabs = ["export", "import"].map((n) => ({ tab: must<HTMLButtonElement>(doc, `archtab-${n}`), panel: must(doc, `archpanel-${n}`) }));
  const panel = must(doc, "page-archive");

  let total = 0;
  let exporting = false;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  function renderButtons() {
    exportBtn.disabled = exporting || total === 0;
    deleteBtn.disabled = total === 0;
  }

  async function refresh() {
    try {
      // Counting and listing skip the worker when the store folder does not exist.
      const sessions = await archive.list();
      total = sessions.length;
      count.textContent = total === 0 ? "No archived sessions." : `${total} archived ${total === 1 ? "session" : "sessions"}.`;
      list.replaceChildren(
        ...sessions.map((s) => {
          const li = el("li", "archive-item");
          li.append(el("span", "archive-title", s.title || "(no title)"), el("span", "session-meta", `${s.rootAddress ? `${s.rootAddress}, ` : ""}${s.topicCount} topics, archived ${new Date(s.archivedAt).toLocaleString()}`));
          return li;
        }),
      );
    } catch (error) {
      total = 0;
      count.textContent = `The archive could not be read: ${error instanceof Error ? error.message : "error"}`;
      list.replaceChildren();
    }
    renderButtons();
  }

  function showTab(i: number) {
    tabs.forEach(({ tab, panel: p }, k) => {
      tab.setAttribute("aria-selected", String(k === i));
      tab.tabIndex = k === i ? 0 : -1;
      p.hidden = k !== i;
    });
  }
  tabs.forEach(({ tab }, i) => {
    tab.addEventListener("click", () => showTab(i));
    tab.addEventListener("keydown", (e) => {
      const next = nextTabIndex(e.key, i, tabs.length);
      if (next === null) return;
      e.preventDefault();
      showTab(next);
      tabs[next]!.tab.focus();
    });
  });

  exportBtn.addEventListener("click", async () => {
    exporting = true;
    renderButtons();
    exportStatus.textContent = "Preparing…";
    try {
      const now = new Date();
      const { text, sessions } = await archive.exportScript(now.getTime());
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      const a = doc.createElement("a");
      a.href = url;
      a.download = exportFileName(now);
      doc.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      exportStatus.textContent = `Downloaded ${sessions} ${sessions === 1 ? "session" : "sessions"}.`;
    } catch (error) {
      // A read failure downloads nothing.
      exportStatus.textContent = `Nothing was downloaded: ${error instanceof Error ? error.message : "error"}`;
    } finally {
      exporting = false;
      renderButtons();
    }
  });

  importBtn.addEventListener("click", () => {
    importFile.value = "";
    importFile.click();
  });

  importFile.addEventListener("change", async () => {
    const file = importFile.files?.[0];
    if (!file) return;
    results.replaceChildren();
    if (file.size > MAX_ARCHIVE_IMPORT_BYTES) {
      importStatus.textContent = "Not imported: the file is larger than 2 MB.";
      return;
    }
    const text = decodeUtf8(await file.arrayBuffer());
    if (text === null) {
      importStatus.textContent = "Not imported: the file is not valid UTF-8 text.";
      return;
    }
    importBtn.disabled = true;
    importStatus.textContent = "Checking and importing…";
    try {
      const report = await archive.importScript(text, Date.now());
      importStatus.textContent = `Imported ${report.sessions.length} ${report.sessions.length === 1 ? "session" : "sessions"}.`;
      for (const r of report.sessions) results.append(el("li", undefined, `${r.title || r.sessionId}${r.rootAddress ? ` (${r.rootAddress})` : ""}: ${OUTCOME_TEXT[r.outcome]}`));
      announceArchiveChange();
    } catch (error) {
      importStatus.textContent = `Not imported, nothing was changed: ${error instanceof Error ? error.message : "error"}`;
    } finally {
      importBtn.disabled = false;
      await refresh();
    }
  });

  deleteBtn.addEventListener("click", async () => {
    if (!(await confirmDialog({ title: "Delete the archive?", message: `The archive holds ${total} ${total === 1 ? "session" : "sessions"}. This cannot be undone. Download it first if you want a copy.`, confirmLabel: "Delete archive", danger: true }))) return;
    deleteStatus.textContent = "Deleting…";
    try {
      await archive.deleteStore();
      deleteStatus.textContent = "The archive was deleted.";
      announceArchiveChange();
    } catch (error) {
      deleteStatus.textContent = `Could not delete the archive: ${error instanceof Error ? error.message : "error"}`;
    }
    await refresh();
  });

  // Refresh when the tab is shown, when the page gets focus and when another page changes the archive.
  new MutationObserver(() => {
    if (!panel.hidden) void refresh();
  }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("focus", () => {
    if (!panel.hidden) void refresh();
  });
  try {
    new BroadcastChannel(ARCHIVE_CHANNEL).addEventListener("message", () => void refresh());
  } catch {
    /* focus refresh still works */
  }
  window.addEventListener("pagehide", () => void archive.shutdown());
  showTab(0);
  if (!panel.hidden) void refresh();
  renderButtons();
}
