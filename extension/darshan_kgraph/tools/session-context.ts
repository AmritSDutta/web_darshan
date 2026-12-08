// The side panel's link to the ontology tools: reads the current chat session's saved ontology from IndexedDB
// and keeps a page-local mirror for queries. It does not need the options page to be open.
import { OntologyMirror } from "../relate/mirror.ts";
import type { EngineLoader } from "../relate/engine.ts";
import type { SessionStore } from "../store/session-store.ts";
import type { Candidate } from "../core/past-search.ts";
import { buildProfile, type SessionProfile } from "../core/profile.ts";
import { loadPastSettings, type PastSettings } from "../past-settings.ts";
import { executeKgraphTool, type KgraphSession, type PastSearchDeps } from "./index.ts";

type Store = Pick<SessionStore, "readSession" | "loadOntology" | "loadProfile" | "listProfiles" | "listSessions" | "listOntologyReady">;

export interface KgraphSidebarDeps {
  getStore: () => Promise<Store>;
  currentSessionId: () => string | null;
  loader: EngineLoader;
  pastSettings?: () => Promise<PastSettings>;
  /** Archived sessions, once the archive exists. */
  archived?: () => Promise<Candidate[]>;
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

export function createKgraphSidebar({ getStore, currentSessionId, loader, pastSettings = () => loadPastSettings(), archived }: KgraphSidebarDeps) {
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
      const [profile, saved] = await Promise.all([store.loadProfile(id), store.loadOntology(id)]);
      return { sessionId: id, profile, record: saved?.ok ? saved.record : null };
    },
    live: async () => liveCandidates(await getStore()),
    ...(archived ? { archived } : {}),
    settings: pastSettings,
  };

  /** True when there is another live session to compare with (archived ones join in PR 12). */
  async function hasPast(): Promise<boolean> {
    const id = currentSessionId();
    const store = await getStore();
    const [profiles, ready] = await Promise.all([store.listProfiles(), store.listOntologyReady()]);
    return profiles.some((p) => p.sessionId !== id) || [...ready].some((x) => x !== id);
  }

  return {
    load,
    hasPast,
    run: (name: string, args: unknown) => executeKgraphTool(name, args, { getSession: load, mirror, past }),
    dispose: () => mirror.dispose(),
  };
}
