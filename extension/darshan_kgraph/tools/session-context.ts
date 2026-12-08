// The side panel's link to the ontology tools: reads the current chat session's saved ontology from IndexedDB
// and keeps a page-local mirror for queries. It does not need the options page to be open.
import { OntologyMirror } from "../relate/mirror.ts";
import type { EngineLoader } from "../relate/engine.ts";
import type { SessionStore } from "../store/session-store.ts";
import { executeKgraphTool, type KgraphSession } from "./index.ts";

export interface KgraphSidebarDeps {
  getStore: () => Promise<Pick<SessionStore, "readSession" | "loadOntology">>;
  currentSessionId: () => string | null;
  loader: EngineLoader;
}

export function createKgraphSidebar({ getStore, currentSessionId, loader }: KgraphSidebarDeps) {
  const mirror = new OntologyMirror(loader);

  async function load(): Promise<KgraphSession | null> {
    const id = currentSessionId();
    if (!id) return null;
    const store = await getStore();
    const [session, saved] = await Promise.all([store.readSession(id), store.loadOntology(id)]);
    if (!session) return null;
    return { sessionId: id, title: session.summary?.title ?? "", record: saved?.ok ? saved.record : null };
  }

  return {
    load,
    run: (name: string, args: unknown) => executeKgraphTool(name, args, { getSession: load, mirror }),
    dispose: () => mirror.dispose(),
  };
}
