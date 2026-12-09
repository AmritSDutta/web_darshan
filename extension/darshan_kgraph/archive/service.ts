// What the archive worker does with each request. One request at a time; the store opens on the first one,
// and a cut-off import is undone right after opening.
import * as store from "./store.ts";

export type ArchiveOp =
  | { op: "count" }
  | { op: "list" }
  | { op: "loadRecord"; sessionId: string; rootAddress?: string }
  | { op: "write"; entries: store.ArchiveEntry[] }
  | { op: "prune"; cutoff: number }
  | { op: "setClusters"; rows: { sessionId: string; rootAddress: string; cCluster: number }[] }
  | { op: "export"; now: number }
  | { op: "import"; text: string; now: number }
  | { op: "close" };

export type ArchiveReply = { ok: true; result: unknown } | { ok: false; error: string; locked?: boolean };

export interface ServiceDeps {
  /** Opens the durable store (opfs://darshan_kgraph_v1). Throws an error named RelateLocked when another tab holds it. */
  open: () => Promise<store.Db & { free?: () => void }>;
  /** A fresh, empty in-memory store for checking an import. */
  scratch: () => store.Db & { free?: () => void };
}

export function isLockedError(e: unknown): boolean {
  return e instanceof Error && (e.name === "RelateLocked" || /storage locked/i.test(e.message));
}

export function createArchiveService({ open, scratch }: ServiceDeps) {
  let db: (store.Db & { free?: () => void }) | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  async function ensure() {
    if (db) return db;
    db = await open();
    store.recoverJournal(db);
    return db;
  }

  async function perform(req: ArchiveOp): Promise<unknown> {
    if (req.op === "close") {
      db?.free?.();
      db = null;
      return true;
    }
    const d = await ensure();
    switch (req.op) {
      case "count":
        return store.countSessions(d);
      case "list":
        return store.listSessions(d);
      case "loadRecord":
        return store.loadRecord(d, req.sessionId, req.rootAddress ?? "");
      case "write":
        for (const e of req.entries) store.writeSession(d, e);
        return req.entries.length;
      case "prune":
        return store.pruneOlderThan(d, req.cutoff);
      case "setClusters":
        return store.setClusters(d, req.rows);
      case "export":
        return store.exportScript(d, new Date(req.now));
      case "import": {
        const s = scratch();
        try {
          return store.importScript(d, req.text, req.now, s);
        } finally {
          s.free?.();
        }
      }
    }
  }

  return {
    handle(req: ArchiveOp): Promise<ArchiveReply> {
      const next = queue.then(async (): Promise<ArchiveReply> => {
        try {
          return { ok: true, result: await perform(req) };
        } catch (error) {
          if (isLockedError(error)) {
            db = null;
            return { ok: false, error: "The archive is open in another tab.", locked: true };
          }
          return { ok: false, error: error instanceof Error ? error.message : "The archive failed." };
        }
      });
      queue = next.catch(() => undefined);
      return next;
    },
  };
}
