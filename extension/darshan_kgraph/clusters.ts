// Session clusters on the options page: reads every live and archived session profile, runs Louvain
// (core/cluster.ts) and writes each session's cCluster back to its profile, in IndexedDB and in the archive.
// Update runs it seeded, so the grouping stays close to the last one; Re-evaluate clusters runs it fresh.
import { clusterSessions } from "./core/cluster.ts";
import type { ArchiveClient } from "./archive/client.ts";
import { loadViewData } from "./session-view/data.ts";
import type { SessionStore } from "./store/session-store.ts";

type Store = Pick<SessionStore, "listSessions" | "listProfiles" | "listOntologyReady" | "loadOntology" | "saveClusters">;
type Archive = Pick<ArchiveClient, "list" | "loadRecord" | "setClusters">;

export interface ReclusterResult {
  /** Sessions that were clustered. */
  sessions: number;
  /** Clusters with two or more sessions. */
  groups: number;
  /** Why archived sessions were left out ("" when they were included). */
  archiveProblem: string;
}

export async function reclusterSessions(store: Store, archive: Archive, { fresh }: { fresh: boolean }): Promise<ReclusterResult> {
  const data = await loadViewData(store, archive, null);
  // A fresh run renumbers every cluster, so it needs the archive; a seeded run (after Update) goes on without it.
  if (fresh && data.archiveProblem) throw new Error(`${data.archiveProblem} Clusters were not changed; try again when the archive can be read.`);
  const all = [...data.live, ...data.archived];
  const assigned = clusterSessions(
    all.map((n) => ({ key: n.key, topWords: n.topWords, ...(n.cCluster !== undefined ? { cCluster: n.cCluster } : {}) })),
    { seeded: !fresh },
  );
  await store.saveClusters(new Map(data.live.map((n) => [n.sessionId, assigned.get(n.key)!])));
  let archiveProblem = data.archiveProblem;
  const archivedRows = data.archived.filter((n) => assigned.get(n.key) !== n.cCluster).map((n) => ({ sessionId: n.sessionId, rootAddress: n.rootAddress, cCluster: assigned.get(n.key)! }));
  if (archivedRows.length) {
    try {
      await archive.setClusters(archivedRows);
    } catch (error) {
      archiveProblem = `Archived sessions kept their old clusters: ${error instanceof Error ? error.message : "the archive could not be written"}.`;
    }
  }
  const sizes = new Map<number, number>();
  for (const id of assigned.values()) sizes.set(id, (sizes.get(id) ?? 0) + 1);
  return { sessions: all.length, groups: [...sizes.values()].filter((s) => s > 1).length, archiveProblem };
}
