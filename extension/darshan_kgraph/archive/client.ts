// The page side of the archive: starts the dedicated worker only when there is work, sends one request at a
// time, closes and terminates the worker 5 seconds after the last call (at once after a timeout), and retries
// a few times when another tab holds the store.
import type { OntologyRecord } from "../core/types.ts";
import type { ArchiveOp, ArchiveReply } from "./service.ts";
import { ARCHIVE_NAME, type ArchiveEntry, type ArchivedSummary, type ImportReport } from "./store.ts";

export interface WorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface ArchiveClientOptions {
  createWorker: () => WorkerLike;
  /** Whether the store folder exists. Reads and prunes skip the worker when it does not. */
  storeExists: () => Promise<boolean>;
  /** Deletes the store folder (the worker is closed first). */
  removeStore: () => Promise<void>;
  idleMs?: number;
  timeoutMs?: number;
  importTimeoutMs?: number;
  lockRetries?: number;
  lockDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class ArchiveLockedError extends Error {
  constructor() {
    super("The archive is open in another tab. Close the other options page or side panel and try again.");
    this.name = "ArchiveLockedError";
  }
}

export class ArchiveTimeoutError extends Error {
  constructor() {
    super("The archive did not answer in time.");
    this.name = "ArchiveTimeoutError";
  }
}

export class ArchiveClient {
  private worker: WorkerLike | null = null;
  private nextId = 1;
  private pending = new Map<number, (reply: ArchiveReply) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private o: Required<ArchiveClientOptions>;

  constructor(options: ArchiveClientOptions) {
    this.o = {
      idleMs: 5000,
      timeoutMs: 20000,
      importTimeoutMs: 120000,
      lockRetries: 3,
      lockDelayMs: 2000,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...options,
    };
  }

  // --- public operations -------------------------------------------------------------------------------------

  async exists(): Promise<boolean> {
    try {
      return await this.o.storeExists();
    } catch {
      return false;
    }
  }

  /** Number of archived sessions. 0 without starting the worker when the store does not exist. */
  async count(): Promise<number> {
    if (!(await this.exists())) return 0;
    return (await this.call({ op: "count" })) as number;
  }

  async list(): Promise<ArchivedSummary[]> {
    if (!(await this.exists())) return [];
    return (await this.call({ op: "list" })) as ArchivedSummary[];
  }

  async loadRecord(sessionId: string, rootAddress = ""): Promise<{ ok: true; record: OntologyRecord } | { ok: false; reason: string } | null> {
    if (!(await this.exists())) return null;
    return (await this.call({ op: "loadRecord", sessionId, rootAddress })) as never;
  }

  /** Writes sessions into the archive (only on delete, and by import). */
  async write(entries: ArchiveEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.call({ op: "write", entries });
  }

  /** Sets cCluster on archived sessions. Skips the worker when there is nothing to write or no store. */
  async setClusters(rows: { sessionId: string; rootAddress: string; cCluster: number }[]): Promise<number> {
    if (rows.length === 0 || !(await this.exists())) return 0;
    return (await this.call({ op: "setClusters", rows })) as number;
  }

  /** Removes archived sessions archived before `cutoff`. Deletes the folder when that leaves it empty. */
  async prune(cutoff: number): Promise<{ removed: number; remaining: number }> {
    if (!(await this.exists())) return { removed: 0, remaining: 0 };
    const result = (await this.call({ op: "prune", cutoff })) as { removed: number; remaining: number };
    if (result.remaining === 0) await this.deleteStore();
    return result;
  }

  async exportScript(now: number): Promise<{ text: string; sessions: number }> {
    return (await this.call({ op: "export", now })) as { text: string; sessions: number };
  }

  async importScript(text: string, now: number): Promise<ImportReport> {
    return (await this.call({ op: "import", text, now }, this.o.importTimeoutMs)) as ImportReport;
  }

  /** Closes the worker and deletes the store folder. Only on an explicit request; never to rebuild a store. */
  async deleteStore(): Promise<void> {
    await this.enqueue(async () => {
      await this.closeNow();
      await this.o.removeStore();
    });
  }

  /**
   * Closes the store and stops the worker. It runs in the same queue as every request, so a request made
   * while the worker is closing waits for the close and then starts a fresh worker, instead of being posted
   * to a worker that is about to be terminated.
   */
  async shutdown(): Promise<void> {
    await this.enqueue(() => this.closeNow());
  }

  private async closeNow(): Promise<void> {
    if (!this.worker) return;
    this.clearIdle();
    try {
      await this.send({ op: "close" }, 3000);
    } catch {
      /* terminate anyway */
    }
    this.terminate();
  }

  /** Runs `fn` after everything queued before it; later work waits for it. */
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const job = this.queue.then(fn);
    this.queue = job.catch(() => undefined);
    return job;
  }

  // --- internals ---------------------------------------------------------------------------------------------

  private call(req: ArchiveOp, timeoutMs = this.o.timeoutMs): Promise<unknown> {
    return this.enqueue(async () => {
      for (let attempt = 0; ; attempt++) {
        const reply = await this.send(req, timeoutMs);
        if (reply.ok) return reply.result;
        if (reply.locked) {
          this.terminate();
          if (attempt < this.o.lockRetries) {
            await this.o.sleep(this.o.lockDelayMs);
            continue;
          }
          throw new ArchiveLockedError();
        }
        throw new Error(reply.error);
      }
    });
  }

  private send(req: ArchiveOp, timeoutMs: number): Promise<ArchiveReply> {
    this.clearIdle();
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise<ArchiveReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        // A worker that does not answer is stopped at once; a cut-off import is undone when the store opens again.
        this.terminate();
        reject(new ArchiveTimeoutError());
      }, timeoutMs);
      this.pending.set(id, (reply) => {
        clearTimeout(timer);
        resolve(reply);
        if (req.op !== "close") this.scheduleIdle();
      });
      worker.postMessage({ id, req });
    });
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const w = this.o.createWorker();
    w.onmessage = (event) => {
      const { id, reply } = event.data as { id: number; reply: ArchiveReply };
      const done = this.pending.get(id);
      this.pending.delete(id);
      done?.(reply);
    };
    w.onerror = () => this.terminate();
    this.worker = w;
    return w;
  }

  private scheduleIdle() {
    this.clearIdle();
    this.idleTimer = setTimeout(() => void this.shutdown(), this.o.idleMs);
  }

  private clearIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private terminate() {
    this.clearIdle();
    this.worker?.terminate();
    this.worker = null;
    // Requests still waiting on a stopped worker get an answer now instead of hanging until their timeout.
    for (const done of this.pending.values()) done({ ok: false, error: "The archive worker stopped." });
    this.pending.clear();
  }

  isRunning(): boolean {
    return this.worker !== null;
  }
}

/** OPFS helpers for extension pages. The engine keeps a store in relate/<name>/ under the origin's OPFS root. */
export async function opfsStoreExists(name = ARCHIVE_NAME): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) return false;
  try {
    const root = await navigator.storage.getDirectory();
    const base = await root.getDirectoryHandle("relate");
    await base.getDirectoryHandle(name);
    return true;
  } catch {
    return false;
  }
}

export async function opfsRemoveStore(name = ARCHIVE_NAME): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) return;
  const root = await navigator.storage.getDirectory();
  let base: FileSystemDirectoryHandle;
  try {
    base = await root.getDirectoryHandle("relate");
  } catch {
    return;
  }
  try {
    await base.removeEntry(name, { recursive: true });
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return;
    throw error;
  }
}

/** The archive client used in extension pages. */
export function createBrowserArchiveClient(): ArchiveClient {
  return new ArchiveClient({
    createWorker: () => new Worker(chrome.runtime.getURL("dist/archive-worker.js"), { type: "module" }) as unknown as WorkerLike,
    storeExists: () => opfsStoreExists(),
    removeStore: () => opfsRemoveStore(),
  });
}
