// The Session reader: the only code that turns stored turns into the messages the core reads.
// It uses read-only transactions and never changes a record.
import { META_STORE, SESSION_META_PREFIX, TURNS_BY_SESSION, TURNS_STORE, reqDone } from "./db.ts";
import type { SessionSources, SessionMessage } from "../core/types.ts";
import type { SessionSummary, SessionTurn } from "./session-store.ts";

export interface ReaderApi {
  /** The session's messages in turn order, or null when the session does not exist ("Session not found"). */
  readSession(sessionId: string, options?: { includeDeleted?: boolean }): Promise<{ summary: SessionSummary | null; sources: SessionSources } | null>;
}

export function turnsToMessages(turns: SessionTurn[]): SessionMessage[] {
  const messages: SessionMessage[] = [];
  for (const turn of [...turns].sort((a, b) => a.turnNumber - b.turnNumber)) {
    const user = turn.userPrompt?.trim();
    const assistant = turn.agentMessage?.trim();
    if (user) messages.push({ sender: "user", text: user });
    if (assistant) messages.push({ sender: "assistant", text: assistant });
  }
  return messages;
}

export function createReaderApi(db: IDBDatabase): ReaderApi {
  return {
    async readSession(sessionId, options = {}) {
      const tx = db.transaction([TURNS_STORE, META_STORE], "readonly");
      const metaRow = (await reqDone(tx.objectStore(META_STORE).get(SESSION_META_PREFIX + sessionId))) as { value: SessionSummary } | undefined;
      const turns = (await reqDone(tx.objectStore(TURNS_STORE).index(TURNS_BY_SESSION).getAll(IDBKeyRange.only(sessionId)))) as SessionTurn[];
      if (!metaRow && turns.length === 0) return null;
      // A session being deleted is gone for runs; only the delete flow still reads it.
      if (metaRow?.value.deleted && !options.includeDeleted) return null;
      const rootAddress = metaRow?.value.rootAddress ?? "";
      return { summary: metaRow?.value ?? null, sources: { sessionId, ...(rootAddress ? { rootAddress } : {}), messages: turnsToMessages(turns) } };
    },
  };
}
