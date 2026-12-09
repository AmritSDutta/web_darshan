// Gathers the sessions for the Session view. Live sessions come from IndexedDB (a profile is computed from
// the saved ontology when it is missing); archived ones from the archive, always, whatever the Session search
// setting. If the archive cannot be read, live sessions are still returned with the reason.
import { buildProfile } from "../core/profile.ts";
import type { OntologyRecord } from "../core/types.ts";
import type { ArchiveClient } from "../archive/client.ts";
import type { SessionStore } from "../store/session-store.ts";
import type { SessionNode } from "./model.ts";
import { rootOf, sessionKey } from "../core/root.ts";

type Store = Pick<SessionStore, "listSessions" | "listProfiles" | "listOntologyReady" | "loadOntology">;
type Archive = Pick<ArchiveClient, "list" | "loadRecord">;

export interface ViewData {
  live: SessionNode[];
  archived: SessionNode[];
  /** Why archived sessions are missing, when the archive could not be read. */
  archiveProblem: string;
  /** Live sessions left out because they have neither an ontology nor a profile. */
  withoutOntology: number;
}

export async function loadViewData(store: Store, archive: Archive, activeId: string | null): Promise<ViewData> {
  const [sessions, profiles, ready] = await Promise.all([store.listSessions(), store.listProfiles(), store.listOntologyReady()]);
  const profileById = new Map(profiles.map((p) => [p.sessionId, p]));
  const live: SessionNode[] = [];
  let withoutOntology = 0;
  for (const s of sessions) {
    const saved = ready.has(s.sessionId) ? await store.loadOntology(s.sessionId) : null;
    const record = saved?.ok ? saved.record : null;
    const profile = profileById.get(s.sessionId) ?? (record ? buildProfile({ sessionId: s.sessionId, title: s.title, record, messages: [], now: s.updatedAt }) : null);
    if (!profile) {
      withoutOntology += 1;
      continue;
    }
    const rootAddress = rootOf(s);
    live.push({ key: sessionKey({ sessionId: s.sessionId, rootAddress }), sessionId: s.sessionId, rootAddress, title: s.title || profile.title, source: "live", writtenAt: profile.writtenAt, topicCount: record?.topics.length ?? 0, topWords: profile.topWords, active: s.sessionId === activeId, ...(profile.cCluster !== undefined ? { cCluster: profile.cCluster } : {}) });
  }
  let archived: SessionNode[] = [];
  let archiveProblem = "";
  try {
    archived = (await archive.list()).map((a) => ({ key: sessionKey(a), sessionId: a.sessionId, rootAddress: a.rootAddress, title: a.title, source: "archived" as const, writtenAt: a.archivedAt, topicCount: a.topicCount, topWords: a.topWords, active: false, ...(a.cCluster !== undefined ? { cCluster: a.cCluster } : {}) }));
  } catch (error) {
    archiveProblem = `Archived sessions are not shown: ${error instanceof Error ? error.message : "the archive could not be read"}.`;
  }
  return { live, archived, archiveProblem, withoutOntology };
}

/** The record of one session for the read-only session screen, validated before it is drawn. */
export async function loadSessionRecord(node: Pick<SessionNode, "sessionId" | "rootAddress" | "source">, store: Pick<SessionStore, "loadOntology">, archive: Pick<ArchiveClient, "loadRecord">): Promise<{ ok: true; record: OntologyRecord } | { ok: false; reason: string }> {
  try {
    const loaded = node.source === "live" ? await store.loadOntology(node.sessionId) : await archive.loadRecord(node.sessionId, node.rootAddress);
    if (!loaded) return { ok: false, reason: node.source === "live" ? "This session has no ontology yet." : "This session is no longer in the archive." };
    return loaded.ok ? loaded : { ok: false, reason: `The ontology is not valid: ${loaded.reason}` };
  } catch (error) {
    return { ok: false, reason: `The session could not be loaded: ${error instanceof Error ? error.message : "error"}` };
  }
}
