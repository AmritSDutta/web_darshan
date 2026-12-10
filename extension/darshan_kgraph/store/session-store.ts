import {
  META_STORE,
  ONTOLOGY_KEY_PREFIX,
  PROFILE_KEY_PREFIX,
  GIST_KEY_PREFIX,
  SESSION_META_PREFIX,
  TURNS_BY_SESSION,
  STUDY_KEY_PREFIX,
  TURNS_STORE,
  USAGE_KEY_PREFIX,
  openSessionsDb,
  reqDone,
  txDone,
} from "./db.ts";
import { createReaderApi, type ReaderApi } from "./session-reader.ts";
import { cutAt, wellFormed } from "../core/text.ts";
import { validateProfile } from "../core/profile.ts";
import { createResultsApi, type ResultsApi } from "./results-store.ts";

export interface SessionTurn {
  id: string;
  sessionId: string;
  turnNumber: number;
  userPrompt?: string;
  agentMessage?: string;
  timestamp: number;
}

export interface SessionSummary {
  sessionId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  turnCount: number;
  /** Root address of the page the session's chat happened on; absent when it had none. Set by the first turn. */
  rootAddress?: string;
  /** Set while the session is being deleted (archive write in progress); late saves are dropped. */
  deleted?: boolean;
}

export { SESSION_META_PREFIX };
// Keys written next to a session by later features. They are removed with the session.
export const DERIVED_KEY_PREFIXES = [
  ONTOLOGY_KEY_PREFIX,
  USAGE_KEY_PREFIX,
  STUDY_KEY_PREFIX,
  PROFILE_KEY_PREFIX,
  GIST_KEY_PREFIX,
] as const;

const TITLE_MAX = 80;

interface MetaRow {
  key: string;
  value: unknown;
}

/** The longest name a person can give a session (UTF-16 units, like maxlength on the input). */
export const RENAME_MAX = 15;

export function makeTitle(text: string | undefined): string {
  const flat = wellFormed(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > TITLE_MAX ? `${cutAt(flat, TITLE_MAX - 1)}…` : flat;
}

export function newSessionId(): string {
  return crypto.randomUUID();
}

export interface SessionStore extends ReaderApi, ResultsApi {
  appendTurn(input: { sessionId: string; rootAddress?: string; userPrompt?: string; agentMessage?: string }): Promise<SessionTurn>;
  listSessions(): Promise<SessionSummary[]>;
  deleteSession(sessionId: string): Promise<void>;
  /**
   * Gives a session the name the user typed: whitespace folded, cut to RENAME_MAX. Returns the saved name, or
   * null when the name is empty or the session is gone or being deleted. A saved profile takes the name too.
   */
  renameSession(sessionId: string, title: string): Promise<string | null>;
  /** First step of a delete: the session disappears from the list and late saves are dropped. */
  markDeleted(sessionId: string): Promise<void>;
  clearAll(): Promise<void>;
  close(): void;
}

export async function createSessionStore(factory?: IDBFactory, now: () => number = Date.now): Promise<SessionStore> {
  const db = await openSessionsDb(factory);

  return {
    ...createReaderApi(db),
    ...createResultsApi(db),
    async appendTurn({ sessionId, rootAddress = "", userPrompt, agentMessage }) {
      const tx = db.transaction([TURNS_STORE, META_STORE], "readwrite");
      const done = txDone(tx);
      const meta = tx.objectStore(META_STORE);
      const key = SESSION_META_PREFIX + sessionId;
      const existing = (await reqDone(meta.get(key))) as MetaRow | undefined;
      const prior = existing?.value as SessionSummary | undefined;
      // Same session only when the root address is equal too; the recorder starts a new session otherwise.
      if (prior && (prior.rootAddress ?? "") !== rootAddress) {
        tx.abort();
        await done.catch(() => undefined);
        throw new Error("This turn belongs to another page than its session.");
      }
      const timestamp = now();
      const turnNumber = (prior?.turnCount ?? 0) + 1;
      const turn: SessionTurn = {
        id: `${sessionId}:${turnNumber}`,
        sessionId,
        turnNumber,
        ...(userPrompt ? { userPrompt } : {}),
        ...(agentMessage ? { agentMessage } : {}),
        timestamp,
      };
      const summary: SessionSummary = {
        sessionId,
        ...(rootAddress ? { rootAddress } : {}),
        title: prior?.title || makeTitle(userPrompt),
        createdAt: prior?.createdAt ?? timestamp,
        updatedAt: timestamp,
        turnCount: turnNumber,
      };
      tx.objectStore(TURNS_STORE).put(turn);
      meta.put({ key, value: summary } satisfies MetaRow);
      await done;
      return turn;
    },

    async listSessions() {
      const tx = db.transaction(META_STORE, "readonly");
      const range = IDBKeyRange.bound(SESSION_META_PREFIX, `${SESSION_META_PREFIX}\uffff`);
      const rows = (await reqDone(tx.objectStore(META_STORE).getAll(range))) as MetaRow[];
      return rows
        .map((row) => row.value as SessionSummary)
        .filter((s) => !s.deleted)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async deleteSession(sessionId) {
      const tx = db.transaction([TURNS_STORE, META_STORE], "readwrite");
      const done = txDone(tx);
      const turns = tx.objectStore(TURNS_STORE);
      const meta = tx.objectStore(META_STORE);
      const turnKeys = await reqDone(turns.index(TURNS_BY_SESSION).getAllKeys(IDBKeyRange.only(sessionId)));
      for (const key of turnKeys) turns.delete(key);
      meta.delete(SESSION_META_PREFIX + sessionId);
      for (const prefix of DERIVED_KEY_PREFIXES) meta.delete(prefix + sessionId);
      await done;
    },

    async renameSession(sessionId, title) {
      const name = cutAt(wellFormed(title).replace(/\s+/g, " ").trim(), RENAME_MAX).trim();
      if (!name) return null;
      const tx = db.transaction(META_STORE, "readwrite");
      const done = txDone(tx);
      const meta = tx.objectStore(META_STORE);
      const row = (await reqDone(meta.get(SESSION_META_PREFIX + sessionId))) as MetaRow | undefined;
      const summary = row?.value as SessionSummary | undefined;
      if (!row || !summary || summary.deleted) {
        tx.abort();
        await done.catch(() => undefined);
        return null;
      }
      meta.put({ key: row.key, value: { ...summary, title: name } } satisfies MetaRow);
      const profileRow = (await reqDone(meta.get(PROFILE_KEY_PREFIX + sessionId))) as MetaRow | undefined;
      const profile = profileRow ? validateProfile(profileRow.value, sessionId) : null;
      if (profile) meta.put({ key: PROFILE_KEY_PREFIX + sessionId, value: { ...profile, title: name } } satisfies MetaRow);
      await done;
      return name;
    },

    async markDeleted(sessionId) {
      const tx = db.transaction(META_STORE, "readwrite");
      const done = txDone(tx);
      const meta = tx.objectStore(META_STORE);
      const row = (await reqDone(meta.get(SESSION_META_PREFIX + sessionId))) as MetaRow | undefined;
      if (row) meta.put({ key: row.key, value: { ...(row.value as SessionSummary), deleted: true } } satisfies MetaRow);
      await done;
    },

    async clearAll() {
      const tx = db.transaction([TURNS_STORE, META_STORE], "readwrite");
      tx.objectStore(TURNS_STORE).clear();
      tx.objectStore(META_STORE).clear();
      await txDone(tx);
    },

    close() {
      db.close();
    },
  };
}
