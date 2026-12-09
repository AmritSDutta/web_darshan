// Session clusters on the options page, in two steps that run one after the other:
//   1. the IndexedDB (live) sessions: Louvain over their saved profiles, written back to the profiles;
//   2. the archived sessions, against the live clusters, read and written within ARCHIVE_CLUSTER_TIMEOUT_MS.
// Update runs both seeded before it reports done; Re-evaluate clusters runs both fresh. Runs never overlap:
// a run that starts while another is going waits for it.
import { clusterAgainst, clusterSessions } from "./core/cluster.ts";
import { sessionKey } from "./core/root.ts";
import type { ArchiveClient } from "./archive/client.ts";
import type { SessionStore } from "./store/session-store.ts";

type Store = Pick<SessionStore, "listProfiles" | "saveClusters">;
type Archive = Pick<ArchiveClient, "list" | "setClusters">;

/** How long the archive step may take (reading and writing together). The live step is never cut. */
export const ARCHIVE_CLUSTER_TIMEOUT_MS = 10_000;

export interface ReclusterResult {
  /** Sessions that were clustered (live, plus archived when that step finished). */
  sessions: number;
  /** Clusters with two or more sessions. */
  groups: number;
  /** Why archived sessions kept their old numbers ("" when the archive step finished). */
  archiveProblem: string;
}

export interface ReclusterOptions {
  fresh: boolean;
  archiveTimeoutMs?: number;
  /** Cancel of an Update: the archive step is skipped when it is already set. */
  signal?: AbortSignal;
}

let queue: Promise<unknown> = Promise.resolve();
let running = 0;

/** True while a clustering run is in progress or waiting on this page. */
export function clusteringBusy(): boolean {
  return running > 0;
}

/** Runs `work` with a time limit. `expired()` tells the work, between its steps, that the limit has passed. */
function withTimeout<T>(work: (expired: () => boolean) => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      over = true;
      reject(new Error(`the archive did not answer within ${Math.round(ms / 1000)} seconds`));
    }, ms);
  });
  return Promise.race([work(() => over), late]).finally(() => clearTimeout(timer));
}

export function reclusterSessions(store: Store, archive: Archive, options: ReclusterOptions): Promise<ReclusterResult> {
  running += 1;
  const job = queue.then(() => run(store, archive, options));
  queue = job.catch(() => undefined);
  return job.finally(() => (running -= 1));
}

async function run(store: Store, archive: Archive, { fresh, archiveTimeoutMs = ARCHIVE_CLUSTER_TIMEOUT_MS, signal }: ReclusterOptions): Promise<ReclusterResult> {
  // 1. Live sessions: one read of the saved profiles, no ontology is loaded.
  const profiles = await store.listProfiles();
  const liveAssigned = clusterSessions(
    profiles.map((p) => ({ key: sessionKey(p), topWords: p.topWords, ...(p.cCluster !== undefined ? { cCluster: p.cCluster } : {}) })),
    { seeded: !fresh },
  );
  await store.saveClusters(new Map(profiles.map((p) => [p.sessionId, liveAssigned.get(sessionKey(p))!])));
  const live = new Map(profiles.map((p) => [sessionKey(p), { topWords: p.topWords, cCluster: liveAssigned.get(sessionKey(p))! }]));
  const ids = [...liveAssigned.values()];

  // 2. Archived sessions, against the live clusters, within the time limit.
  let archiveProblem = "";
  let archivedCount = 0;
  if (signal?.aborted) {
    archiveProblem = "Archived sessions kept their old clusters: the run was cancelled.";
  } else {
    try {
      await withTimeout(
        async (expired) => {
          const rows = await archive.list();
          // Nothing is written once the limit has passed, so the result never says "kept" for numbers that change later.
          if (expired()) return;
          const assigned = clusterAgainst(
            rows.map((r) => ({ key: sessionKey(r), topWords: r.topWords, ...(r.cCluster !== undefined ? { cCluster: r.cCluster } : {}) })),
            live,
            { seeded: !fresh },
          );
          const changed = rows.filter((r) => assigned.get(sessionKey(r)) !== r.cCluster).map((r) => ({ sessionId: r.sessionId, rootAddress: r.rootAddress, cCluster: assigned.get(sessionKey(r))! }));
          await archive.setClusters(changed);
          archivedCount = rows.length;
          ids.push(...rows.map((r) => assigned.get(sessionKey(r))!));
        },
        archiveTimeoutMs,
      );
    } catch (error) {
      const reason = (error instanceof Error ? error.message : "the archive could not be read").replace(/\.+$/, "");
      archiveProblem = `Archived sessions kept their old clusters: ${reason}.`;
    }
  }

  const sizes = new Map<number, number>();
  for (const id of ids) sizes.set(id, (sizes.get(id) ?? 0) + 1);
  return { sessions: profiles.length + archivedCount, groups: [...sizes.values()].filter((s) => s > 1).length, archiveProblem };
}
