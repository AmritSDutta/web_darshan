// The Memory tab: how much each store holds, and one guarded delete of every memory but the API keys and the
// settings. Pure functions with their stores passed in, so the test is hermetic.
import { SESSIONS_DB_NAME } from "./store/db.ts";
import { ARCHIVE_NAME } from "./archive/store.ts";
import { EXTENSION_TABS_KEY, TAB_HISTORY_KEY } from "./page-root.ts";

export const MEMORY_CHANNEL = "darshan_memory";
export const VAULT_DB_NAME = "webmcp_darshan_secure_vault";

export type SizeKind = "exact" | "estimate" | "unavailable";
export interface StoreSize {
  id: "sessions" | "vault" | "local" | "session" | "archive";
  label: string;
  bytes: number | null;
  kind: SizeKind;
  note?: string;
}

export interface MemoryReport {
  stores: StoreSize[];
  /** Sum of the sizes that could be read. */
  total: number;
  /** "estimate" when any part is an estimate; "at least" when a part could not be read. */
  totalKind: "exact" | "estimate" | "at least";
  /** The browser's own estimate for everything the extension stores, when it reports one. */
  browserUsage: number | null;
}

const utf8 = (s: string) => new TextEncoder().encode(s).length;

/** Size of the saved conversations database, from its rows (an estimate: the browser adds its own overhead). */
export async function idbRowsBytes(factory: IDBFactory, name: string): Promise<number> {
  // Opening a database that does not exist would create an empty one, which would stop its real upgrade from
  // ever adding the stores. So a missing database is aborted at once and counts as 0 bytes.
  const db = await new Promise<IDBDatabase | null>((resolve, reject) => {
    let missing = false;
    const r = factory.open(name);
    r.onupgradeneeded = () => {
      missing = true;
      r.transaction?.abort();
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => (missing ? resolve(null) : reject(r.error ?? new Error("could not open")));
  });
  if (!db) return 0;
  try {
    let bytes = 0;
    for (const storeName of [...db.objectStoreNames]) {
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const req = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      for (const row of rows) bytes += utf8(JSON.stringify(row) ?? "");
    }
    return bytes;
  } finally {
    db.close();
  }
}

/** Size of the archive folder in OPFS: the sum of its files. 0 when the folder does not exist. */
export async function opfsFolderBytes(root: FileSystemDirectoryHandle, name = ARCHIVE_NAME): Promise<number> {
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await (await root.getDirectoryHandle("relate")).getDirectoryHandle(name);
  } catch {
    return 0;
  }
  let bytes = 0;
  const walk = async (d: FileSystemDirectoryHandle) => {
    for await (const entry of (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (entry.kind === "file") bytes += (await (entry as FileSystemFileHandle).getFile()).size;
      else await walk(entry as FileSystemDirectoryHandle);
    }
  };
  await walk(dir);
  return bytes;
}

export interface MeasureDeps {
  idb: IDBFactory | null;
  local: { getBytesInUse?: (keys: null) => Promise<number> } | null;
  session: { getBytesInUse?: (keys: null) => Promise<number> } | null;
  opfsRoot: () => Promise<FileSystemDirectoryHandle | null>;
  estimate: () => Promise<{ usage?: number; usageDetails?: Record<string, number> } | null>;
}

async function read(fn: () => Promise<number>): Promise<number | null> {
  try {
    const n = await fn();
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

export async function measureMemory(deps: MeasureDeps): Promise<MemoryReport> {
  const est = await deps.estimate().catch(() => null);
  const details = est?.usageDetails ?? {};
  const sessions = deps.idb ? await read(() => idbRowsBytes(deps.idb!, SESSIONS_DB_NAME)) : null;
  const local = deps.local?.getBytesInUse ? await read(() => deps.local!.getBytesInUse!(null)) : null;
  const session = deps.session?.getBytesInUse ? await read(() => deps.session!.getBytesInUse!(null)) : null;
  let archive: number | null = null;
  let archiveKind: SizeKind = "exact";
  const root = await deps.opfsRoot().catch(() => null);
  if (root) archive = await read(() => opfsFolderBytes(root));
  if (archive === null && typeof details.fileSystem === "number") {
    // The archive is open in a worker (its files are locked), so take the browser's file-system figure instead.
    archive = details.fileSystem;
    archiveKind = "estimate";
  }
  const stores: StoreSize[] = [
    { id: "sessions", label: `Saved conversations and their ontologies (IndexedDB ${SESSIONS_DB_NAME})`, bytes: sessions, kind: sessions === null ? "unavailable" : "estimate", note: "from the stored rows; the browser adds its own overhead" },
    {
      id: "vault",
      label: `Key that decrypts the API keys (IndexedDB ${VAULT_DB_NAME})`,
      bytes: null,
      kind: "unavailable",
      note: "the browser does not report the size of one IndexedDB database, and this key cannot be read out; it is counted in the browser's estimate below",
    },
    { id: "local", label: "API keys (encrypted) and settings (chrome.storage.local)", bytes: local, kind: local === null ? "unavailable" : "exact" },
    { id: "session", label: "Pause state and recently active tabs (chrome.storage.session)", bytes: session, kind: session === null ? "unavailable" : "exact" },
    { id: "archive", label: `Archive of deleted sessions (OPFS ${ARCHIVE_NAME})`, bytes: archive, kind: archive === null ? "unavailable" : archiveKind },
  ];
  const known = stores.filter((s) => s.bytes !== null);
  const total = known.reduce((n, s) => n + (s.bytes ?? 0), 0);
  const totalKind = known.length < stores.length ? "at least" : known.some((s) => s.kind === "estimate") ? "estimate" : "exact";
  return { stores, total, totalKind, browserUsage: typeof est?.usage === "number" ? est.usage : null };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function sizeText(s: Pick<StoreSize, "bytes" | "kind">): string {
  if (s.bytes === null || s.kind === "unavailable") return "not available";
  return s.kind === "estimate" ? `about ${formatBytes(s.bytes)} (estimate)` : formatBytes(s.bytes);
}

// --- Delete all --------------------------------------------------------------------------------------------------

export interface DeleteDeps {
  /** The tickbox. Nothing is deleted unless it is selected. */
  confirmed: boolean;
  clearSessions: () => Promise<void>;
  /** Deletes the whole archive folder; no copy is kept. */
  deleteArchive: () => Promise<void>;
  /** chrome.storage.session; only the tab list keys are removed, the pause state stays. */
  sessionArea: Pick<chrome.storage.StorageArea, "remove">;
  /** Tells open side panels to clear their chat and release the archive, before the delete. */
  announce: () => void | Promise<void>;
}

export interface DeleteResult {
  done: boolean;
  deleted: string[];
  failed: { part: string; reason: string }[];
  notice: string;
}

export async function deleteAllMemory(deps: DeleteDeps): Promise<DeleteResult> {
  if (!deps.confirmed) return { done: false, deleted: [], failed: [], notice: "Select the tickbox first. Nothing was deleted." };
  await deps.announce();
  const deleted: string[] = [];
  const failed: { part: string; reason: string }[] = [];
  const step = async (part: string, fn: () => Promise<void>) => {
    try {
      await fn();
      deleted.push(part);
    } catch (error) {
      failed.push({ part, reason: error instanceof Error ? error.message : "error" });
    }
  };
  await step("saved conversations with their ontologies, learning paths, token usage, study questions and profiles", deps.clearSessions);
  await step("the archive of deleted sessions", deps.deleteArchive);
  await step("the list of recently active tabs", () => deps.sessionArea.remove([TAB_HISTORY_KEY, EXTENSION_TABS_KEY]));
  const kept = "API keys, the key that decrypts them, every setting and the pause state of each tab were kept.";
  const notice = failed.length
    ? `Not everything was deleted. ${failed.map((f) => `Could not delete ${f.part}: ${f.reason}.`).join(" ")}${deleted.length ? ` Deleted: ${deleted.join("; ")}.` : ""} ${kept}`
    : `Deleted: ${deleted.join("; ")}. The chat in an open side panel was cleared. ${kept}`;
  return { done: failed.length === 0, deleted, failed, notice };
}
