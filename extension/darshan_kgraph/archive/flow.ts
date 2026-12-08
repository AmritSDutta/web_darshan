// Deleting sessions with the archive in front: mark the session deleted (late saves are dropped), read its
// ontology and profile, finish the archive write, and only then remove its records. A failed archive write
// never blocks the delete; the notice says the session was not archived.
import { buildProfile } from "../core/profile.ts";
import type { SessionStore } from "../store/session-store.ts";
import { ArchiveLockedError } from "./client.ts";
import type { ArchiveEntry } from "./store.ts";

export const DEFAULT_RETENTION_DAYS = 30;
export const RETENTION_KEY = "darshan_kgraph_archive_retention_days";
const DAY = 24 * 60 * 60 * 1000;

type Store = Pick<SessionStore, "markDeleted" | "deleteSession" | "loadOntology" | "loadProfile" | "readSession" | "listSessions" | "clearAll">;

export interface ArchiveWriter {
  write(entries: ArchiveEntry[]): Promise<void>;
  prune(cutoff: number): Promise<{ removed: number; remaining: number }>;
}

export function clampRetention(x: unknown): number {
  const n = Math.round(Number(x));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 3650) : DEFAULT_RETENTION_DAYS;
}

export async function loadRetentionDays(area: Pick<chrome.storage.StorageArea, "get"> = chrome.storage.local): Promise<number> {
  const v = await area.get(RETENTION_KEY);
  return v[RETENTION_KEY] === undefined ? DEFAULT_RETENTION_DAYS : clampRetention(v[RETENTION_KEY]);
}

export async function saveRetentionDays(days: number, area: Pick<chrome.storage.StorageArea, "set"> = chrome.storage.local): Promise<void> {
  await area.set({ [RETENTION_KEY]: clampRetention(days) });
}

function notArchivedNotice(error: unknown): string {
  if (error instanceof ArchiveLockedError) return "The session was deleted but not archived: the archive is open in another tab.";
  return `The session was deleted but not archived: ${error instanceof Error ? error.message : "the archive could not be written"}.`;
}

/** The archive entry for a session, or null when it has no valid ontology (nothing to archive). */
async function entryFor(store: Store, sessionId: string, now: number): Promise<ArchiveEntry | null> {
  const saved = await store.loadOntology(sessionId);
  if (!saved?.ok) return null;
  let profile = await store.loadProfile(sessionId);
  if (!profile) {
    const session = await store.readSession(sessionId, { includeDeleted: true });
    profile = buildProfile({ sessionId, title: session?.summary?.title ?? "", record: saved.record, messages: session?.sources.messages ?? [], now });
  }
  return { profile, record: saved.record, archivedAt: now };
}

export async function deleteWithArchive(sessionId: string, deps: { store: Store; archive: ArchiveWriter; now?: number }): Promise<{ archived: boolean; notice: string }> {
  const now = deps.now ?? Date.now();
  await deps.store.markDeleted(sessionId);
  const entry = await entryFor(deps.store, sessionId, now);
  let archived = false;
  let notice = "";
  if (entry) {
    try {
      await deps.archive.write([entry]);
      archived = true;
    } catch (error) {
      notice = notArchivedNotice(error);
    }
  }
  await deps.store.deleteSession(sessionId);
  return { archived, notice: notice || (archived ? "The session was deleted. Its ontology was kept in the archive." : "The session was deleted.") };
}

/**
 * "Clear saved conversations": archives every session that has an ontology, removes archived sessions older
 * than the retention, then deletes all saved conversations. Nothing else in the archive is removed.
 */
export async function clearWithArchive(deps: { store: Store; archive: ArchiveWriter; retentionDays: number; now?: number }): Promise<{ archived: number; pruned: number; notice: string }> {
  const now = deps.now ?? Date.now();
  const sessions = await deps.store.listSessions();
  for (const s of sessions) await deps.store.markDeleted(s.sessionId);
  const entries: ArchiveEntry[] = [];
  for (const s of sessions) {
    const e = await entryFor(deps.store, s.sessionId, now);
    if (e) entries.push(e);
  }
  let archived = 0;
  let pruned = 0;
  const notes: string[] = [];
  try {
    await deps.archive.write(entries);
    archived = entries.length;
  } catch (error) {
    if (entries.length) notes.push(notArchivedNotice(error).replace("The session was", "The sessions were"));
  }
  try {
    pruned = (await deps.archive.prune(now - clampRetention(deps.retentionDays) * DAY)).removed;
  } catch (error) {
    notes.push(`Old archived sessions were not removed: ${error instanceof Error ? error.message : "error"}.`);
  }
  await deps.store.clearAll();
  const summary = `Cleared.${archived ? ` ${archived} ${archived === 1 ? "session was" : "sessions were"} kept in the archive.` : ""}${pruned ? ` ${pruned} archived ${pruned === 1 ? "session" : "sessions"} older than ${clampRetention(deps.retentionDays)} days ${pruned === 1 ? "was" : "were"} removed.` : ""}`;
  return { archived, pruned, notice: [summary, ...notes].join(" ") };
}
