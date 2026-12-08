// Saved results of darshan_kgraph runs, in session_meta next to the conversation.
import { META_STORE, ONTOLOGY_KEY_PREFIX, PROFILE_KEY_PREFIX, SESSION_META_PREFIX, STUDY_KEY_PREFIX, USAGE_KEY_PREFIX, reqDone, txDone } from "./db.ts";
import { validateProfile, type SessionProfile } from "../core/profile.ts";
import { validateStudySet } from "../core/questions.ts";
import { validateRecord } from "../core/record.ts";
import type { OntologyRecord, StudySet } from "../core/types.ts";
import type { StepUsage } from "../core/usage.ts";

export type UsageStep = "ontology" | "path" | "questions";

export interface StoredUsage {
  ontology?: StepUsage;
  path?: StepUsage;
  questions?: StepUsage;
  updatedAt: number;
}

export type OntologyLoad = { ok: true; record: OntologyRecord } | { ok: false; reason: string };

export interface ResultsApi {
  /** null when the session has no saved ontology. An invalid saved record is reported, never replaced. */
  loadOntology(sessionId: string): Promise<OntologyLoad | null>;
  loadUsage(sessionId: string): Promise<StoredUsage | null>;
  /** Session ids that have a saved ontology. */
  listOntologyReady(): Promise<Set<string>>;
  /**
   * Saves a finished step under its own session id. Returns false (and writes nothing) when the session
   * no longer exists, so a run that ends after its session was deleted is dropped.
   */
  saveRun(sessionId: string, patch: { record?: OntologyRecord; study?: StudySet; profile?: SessionProfile; usage?: Partial<Record<UsageStep, StepUsage>> }, now?: number): Promise<boolean>;
  loadProfile(sessionId: string): Promise<SessionProfile | null>;
  /** Every valid saved profile (live sessions only; deleted sessions take theirs with them). */
  listProfiles(): Promise<SessionProfile[]>;
  /** null when the session has no study questions (or the saved set is not valid). */
  loadStudy(sessionId: string): Promise<StudySet | null>;
}

interface Row {
  key: string;
  value: unknown;
}

export function createResultsApi(db: IDBDatabase): ResultsApi {
  return {
    async loadOntology(sessionId) {
      const tx = db.transaction(META_STORE, "readonly");
      const row = (await reqDone(tx.objectStore(META_STORE).get(ONTOLOGY_KEY_PREFIX + sessionId))) as Row | undefined;
      if (!row) return null;
      const checked = validateRecord(row.value);
      return checked.ok ? { ok: true, record: checked.record } : { ok: false, reason: checked.reason };
    },

    async loadUsage(sessionId) {
      const tx = db.transaction(META_STORE, "readonly");
      const row = (await reqDone(tx.objectStore(META_STORE).get(USAGE_KEY_PREFIX + sessionId))) as Row | undefined;
      return row ? (row.value as StoredUsage) : null;
    },

    async listOntologyReady() {
      const tx = db.transaction(META_STORE, "readonly");
      const keys = await reqDone(tx.objectStore(META_STORE).getAllKeys(IDBKeyRange.bound(ONTOLOGY_KEY_PREFIX, `${ONTOLOGY_KEY_PREFIX}\uffff`)));
      return new Set(keys.map((k) => String(k).slice(ONTOLOGY_KEY_PREFIX.length)));
    },

    async loadStudy(sessionId) {
      const tx = db.transaction(META_STORE, "readonly");
      const row = (await reqDone(tx.objectStore(META_STORE).get(STUDY_KEY_PREFIX + sessionId))) as Row | undefined;
      return row ? validateStudySet(row.value, sessionId) : null;
    },

    async loadProfile(sessionId) {
      const tx = db.transaction(META_STORE, "readonly");
      const row = (await reqDone(tx.objectStore(META_STORE).get(PROFILE_KEY_PREFIX + sessionId))) as Row | undefined;
      return row ? validateProfile(row.value, sessionId) : null;
    },

    async listProfiles() {
      const tx = db.transaction(META_STORE, "readonly");
      const rows = (await reqDone(tx.objectStore(META_STORE).getAll(IDBKeyRange.bound(PROFILE_KEY_PREFIX, `${PROFILE_KEY_PREFIX}\uffff`)))) as Row[];
      return rows.map((r) => validateProfile(r.value, String(r.key).slice(PROFILE_KEY_PREFIX.length))).filter((p): p is SessionProfile => p !== null);
    },

    async saveRun(sessionId, patch, now = Date.now()) {
      if (patch.profile && !validateProfile(patch.profile, sessionId)) throw new Error("The session profile was not saved: it is not valid.");
      if (patch.study && (patch.study.sessionId !== sessionId || !validateStudySet(patch.study, sessionId))) {
        throw new Error("The study questions were not saved: they belong to another session or are not valid.");
      }
      if (patch.record) {
        const checked = validateRecord(patch.record);
        if (!checked.ok) throw new Error(`The ontology was not saved: ${checked.reason}`);
      }
      const tx = db.transaction(META_STORE, "readwrite");
      const done = txDone(tx);
      const meta = tx.objectStore(META_STORE);
      const session = (await reqDone(meta.get(SESSION_META_PREFIX + sessionId))) as { value?: { deleted?: boolean } } | undefined;
      if (!session || session.value?.deleted) {
        tx.abort();
        await done.catch(() => undefined);
        return false;
      }
      if (patch.record) meta.put({ key: ONTOLOGY_KEY_PREFIX + sessionId, value: patch.record } satisfies Row);
      if (patch.study) meta.put({ key: STUDY_KEY_PREFIX + sessionId, value: patch.study } satisfies Row);
      if (patch.profile) meta.put({ key: PROFILE_KEY_PREFIX + sessionId, value: patch.profile } satisfies Row);
      if (patch.usage) {
        const old = (await reqDone(meta.get(USAGE_KEY_PREFIX + sessionId))) as Row | undefined;
        const merged: StoredUsage = { ...(old?.value as StoredUsage | undefined), ...patch.usage, updatedAt: now };
        meta.put({ key: USAGE_KEY_PREFIX + sessionId, value: merged } satisfies Row);
      }
      await done;
      return true;
    },
  };
}
