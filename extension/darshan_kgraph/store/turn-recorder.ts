import { newSessionId, type SessionStore } from "./session-store.ts";
import { rootAddressOf } from "../core/root.ts";

export interface TurnRecorderOptions {
  /** Returns the store, opening it on first use. */
  getStore: () => Promise<Pick<SessionStore, "appendTurn">>;
  /** Reads the "Save conversations on this device" setting at call time. */
  isEnabled: () => boolean;
  /** Called with a short message when a write fails. The chat keeps working. */
  onError?: (message: string) => void;
  /** Called after a turn was written, so other pages can refresh their session list. */
  onSaved?: () => void;
  makeId?: () => string;
}

export interface TurnRecorder {
  /** Starts a new session on the next recorded turn. */
  reset(): void;
  currentSessionId(): string | null;
  /** Root address of the current session ("" when its page had none). */
  currentRootAddress(): string;
  /**
   * Saves one finished turn with the address of the page it happened on. A turn on another root address than
   * the current session starts a new session. Never throws and never waits on the caller's critical path.
   */
  record(userPrompt: string, agentMessage: string, pageUrl?: string): Promise<void>;
}

export function createTurnRecorder({ getStore, isEnabled, onError, onSaved, makeId = newSessionId }: TurnRecorderOptions): TurnRecorder {
  let sessionId: string | null = null;
  let rootAddress = "";
  // Turns are appended one at a time so their numbers stay in order.
  let queue: Promise<void> = Promise.resolve();

  return {
    reset() {
      sessionId = null;
      rootAddress = "";
    },
    currentSessionId() {
      return sessionId;
    },
    currentRootAddress() {
      return rootAddress;
    },
    record(userPrompt, agentMessage, pageUrl) {
      if (!isEnabled()) return Promise.resolve();
      if (!userPrompt.trim() && !agentMessage.trim()) return Promise.resolve();
      const root = rootAddressOf(pageUrl);
      if (sessionId && root !== rootAddress) sessionId = null;
      if (!sessionId) {
        sessionId = makeId();
        rootAddress = root;
      }
      const id = sessionId;
      queue = queue.then(async () => {
        try {
          const store = await getStore();
          await store.appendTurn({ sessionId: id, rootAddress: root, userPrompt, agentMessage });
          onSaved?.();
        } catch (error) {
          onError?.(`Could not save this conversation: ${error instanceof Error ? error.message : "storage error"}`);
        }
      });
      return queue;
    },
  };
}
