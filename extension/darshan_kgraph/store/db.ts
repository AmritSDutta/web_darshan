// IndexedDB layout for saved conversations. This is the only file that knows the database name,
// the store names and the upgrade steps; every other module goes through session-store.ts.

export const SESSIONS_DB_NAME = "darshan_sessions";
export const SESSIONS_DB_VERSION = 1;
export const TURNS_STORE = "session_turns";
export const META_STORE = "session_meta";
export const TURNS_BY_SESSION = "bySession";

// Keys in session_meta. Everything keyed by a session id ends with ":<sessionId>".
export const SESSION_META_PREFIX = "session:";
export const ONTOLOGY_KEY_PREFIX = "darshan_kgraph_ontology:";
export const USAGE_KEY_PREFIX = "darshan_kgraph_usage:";
export const STUDY_KEY_PREFIX = "darshan_kgraph_study:";
export const PROFILE_KEY_PREFIX = "darshan_kgraph_profile:";
export const GIST_KEY_PREFIX = "darshan_kgraph_gist:";

export function openSessionsDb(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(SESSIONS_DB_NAME, SESSIONS_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // Upgrade steps only add; existing stores and records are never touched.
      if (!db.objectStoreNames.contains(TURNS_STORE)) {
        const turns = db.createObjectStore(TURNS_STORE, { keyPath: "id" });
        turns.createIndex(TURNS_BY_SESSION, "sessionId", { unique: false });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the sessions database"));
    request.onblocked = () => reject(new Error("The sessions database is blocked by another tab"));
  });
}

export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export function reqDone<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}
