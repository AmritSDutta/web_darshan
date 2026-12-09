// The side panel's link to the ontology tools: reads the current chat session's saved ontology from IndexedDB
// and keeps a page-local mirror for queries. It does not need the options page to be open.
import { OntologyMirror } from "../relate/mirror.ts";
import type { EngineLoader } from "../relate/engine.ts";
import type { SessionStore } from "../store/session-store.ts";
import type { Candidate } from "../core/past-search.ts";
import { buildProfile, type SessionProfile } from "../core/profile.ts";
import { loadPastSettings, type PastSettings } from "../past-settings.ts";
import { executeKgraphTool, type KgraphSession, type PastSearchDeps } from "./index.ts";
import type { ArchiveClient } from "../archive/client.ts";

/** Archived sessions as search candidates; their records load only for the matches. */
export async function archivedCandidates(archive: Pick<ArchiveClient, "list" | "loadRecord">): Promise<Candidate[]> {
  const rows = await archive.list();
  return rows.map((r) => ({
    profile: { version: 1 as const, sessionId: r.sessionId, ...(r.rootAddress ? { rootAddress: r.rootAddress } : {}), title: r.title, writtenAt: r.writtenAt, topWords: r.topWords, ...(r.cCluster !== undefined ? { cCluster: r.cCluster } : {}) },
    source: "archived" as const,
    loadRecord: async () => {
      const loaded = await archive.loadRecord(r.sessionId, r.rootAddress);
      return loaded?.ok ? loaded.record : null;
    },
  }));
}

type Store = Pick<SessionStore, "readSession" | "loadOntology" | "loadProfile" | "listProfiles" | "listSessions" | "listOntologyReady">;

export interface KgraphSidebarDeps {
  getStore: () => Promise<Store>;
  currentSessionId: () => string | null;
  loader: EngineLoader;
  pastSettings?: () => Promise<PastSettings>;
  /** Archived sessions (the archive of deleted sessions). */
  archived?: () => Promise<Candidate[]>;
  /** Whether the archive has anything, without starting its worker. */
  archiveExists?: () => Promise<boolean>;
}

/**
 * Live sessions to compare with: their saved profile, or one computed from their saved ontology when the
 * profile is missing (for example after an import).
 */
export async function liveCandidates(store: Store): Promise<Candidate[]> {
  const [profiles, sessions, ready] = await Promise.all([store.listProfiles(), store.listSessions(), store.listOntologyReady()]);
  const byId = new Map<string, SessionProfile>(profiles.map((p) => [p.sessionId, p]));
  const titles = new Map(sessions.map((s) => [s.sessionId, s]));
  const out: Candidate[] = [];
  for (const s of sessions) {
    let profile = byId.get(s.sessionId) ?? null;
    if (!profile && ready.has(s.sessionId)) {
      const saved = await store.loadOntology(s.sessionId);
      if (saved?.ok) profile = buildProfile({ sessionId: s.sessionId, title: s.title, record: saved.record, messages: [], now: s.updatedAt });
    }
    if (!profile) continue;
    const title = titles.get(s.sessionId)?.title || profile.title;
    out.push({
      profile: { ...profile, title },
      source: "live",
      loadRecord: async () => {
        const saved = await store.loadOntology(s.sessionId);
        return saved?.ok ? saved.record : null;
      },
    });
  }
  return out;
}

export function createKgraphSidebar({ getStore, currentSessionId, loader, pastSettings = () => loadPastSettings(), archived, archiveExists }: KgraphSidebarDeps) {
  const mirror = new OntologyMirror(loader);

  async function load(): Promise<KgraphSession | null> {
    const id = currentSessionId();
    if (!id) return null;
    const store = await getStore();
    const [session, saved] = await Promise.all([store.readSession(id), store.loadOntology(id)]);
    if (!session) return null;
    return { sessionId: id, title: session.summary?.title ?? "", record: saved?.ok ? saved.record : null };
  }

  const past: PastSearchDeps = {
    async current() {
      const id = currentSessionId();
      if (!id) return { sessionId: null, profile: null, record: null };
      const store = await getStore();
      const [profile, saved, session] = await Promise.all([store.loadProfile(id), store.loadOntology(id), store.readSession(id)]);
      return { sessionId: id, rootAddress: session?.summary?.rootAddress ?? "", profile, record: saved?.ok ? saved.record : null };
    },
    live: async () => liveCandidates(await getStore()),
    ...(archived ? { archived } : {}),
    settings: pastSettings,
  };

  /** True when there is another session to compare with: a live one, or an archived one when Session search is on. */
  async function hasPast(): Promise<boolean> {
    const id = currentSessionId();
    const store = await getStore();
    const [profiles, ready] = await Promise.all([store.listProfiles(), store.listOntologyReady()]);
    if (profiles.some((p) => p.sessionId !== id) || [...ready].some((x) => x !== id)) return true;
    if (!archiveExists) return false;
    const settings = await pastSettings();
    return settings.enabled && (await archiveExists().catch(() => false));
  }

  return {
    load,
    hasPast,
    run: (name: string, args: unknown) => executeKgraphTool(name, args, { getSession: load, mirror, past }),
    dispose: () => mirror.dispose(),
  };
}
