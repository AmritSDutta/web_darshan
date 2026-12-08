// The Memory tab.
import { pageArchive, announceArchiveChange } from "../archive/shared.ts";
import { deleteAllMemory, measureMemory, MEMORY_CHANNEL, sizeText, formatBytes, type MemoryReport } from "../memory.ts";
import { registerThisPage } from "../page-root.ts";
import { createSessionStore } from "../store/session-store.ts";

function must<T extends HTMLElement>(doc: Document, id: string): T {
  const node = doc.getElementById(id);
  if (!node) throw new Error(`Missing #${id} in options.html`);
  return node as T;
}

export function initMemorySection(doc: Document): void {
  const panel = must(doc, "page-memory");
  const rows = must(doc, "memoryRows");
  const total = must(doc, "memoryTotal");
  const browser = must(doc, "memoryBrowser");
  const includeOpfs = must<HTMLInputElement>(doc, "memoryIncludeOpfs");
  const confirm = must<HTMLInputElement>(doc, "memoryConfirm");
  const button = must<HTMLButtonElement>(doc, "memoryDeleteBtn");
  const notice = must(doc, "memoryNotice");
  includeOpfs.checked = false;
  confirm.checked = false;
  button.disabled = true;

  function render(r: MemoryReport) {
    rows.replaceChildren(
      ...r.stores.map((s) => {
        const tr = doc.createElement("tr");
        const th = doc.createElement("th");
        th.scope = "row";
        th.textContent = s.label;
        const td = doc.createElement("td");
        td.textContent = sizeText(s);
        if (s.note && s.kind !== "exact") td.title = s.note;
        tr.append(th, td);
        return tr;
      }),
    );
    total.textContent = r.totalKind === "exact" ? formatBytes(r.total) : r.totalKind === "estimate" ? `about ${formatBytes(r.total)} (estimate)` : `at least ${formatBytes(r.total)} (some parts are not available)`;
    browser.textContent = r.browserUsage === null ? "" : `The browser estimates that the extension's IndexedDB and file storage use about ${formatBytes(r.browserUsage)} in all.`;
  }

  async function refresh() {
    render(
      await measureMemory({
        idb: typeof indexedDB === "undefined" ? null : indexedDB,
        local: chrome.storage.local as never,
        session: chrome.storage.session as never,
        opfsRoot: async () => (navigator.storage?.getDirectory ? navigator.storage.getDirectory() : null),
        estimate: async () => (navigator.storage?.estimate ? ((await navigator.storage.estimate()) as never) : null),
      }),
    );
  }

  confirm.addEventListener("change", () => (button.disabled = !confirm.checked));
  button.addEventListener("click", async () => {
    if (!confirm.checked) return;
    button.disabled = true;
    notice.textContent = "Deleting…";
    const store = await createSessionStore();
    let result;
    const includeArchive = includeOpfs.checked;
    try {
      result = await deleteAllMemory({
        confirmed: confirm.checked,
        includeArchive,
        clearSessions: () => store.clearAll(),
        deleteArchive: () => pageArchive().deleteStore(),
        sessionArea: chrome.storage.session,
        announce: async () => {
          // Open side panels clear their chat and close their archive worker, so the archive can be deleted.
          const c = new BroadcastChannel(MEMORY_CHANNEL);
          c.postMessage("clear");
          c.close();
          if (includeArchive) await new Promise((r) => setTimeout(r, 600));
        },
      });
    } finally {
      store.close();
    }
    registerThisPage();
    try {
      const c = new BroadcastChannel("darshan_sessions");
      c.postMessage("changed");
      c.close();
    } catch {
      /* other tabs refresh on focus */
    }
    if (includeArchive) announceArchiveChange();
    includeOpfs.checked = false;
    confirm.checked = false;
    button.disabled = true;
    notice.textContent = result.notice;
    await refresh();
  });

  new MutationObserver(() => {
    if (!panel.hidden) {
      includeOpfs.checked = false;
      confirm.checked = false;
      button.disabled = true;
      void refresh();
    }
  }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  if (!panel.hidden) void refresh();
}
