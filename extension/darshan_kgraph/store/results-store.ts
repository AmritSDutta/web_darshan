// Saved results of darshan_kgraph runs, in session_meta next to the conversation.
import { META_STORE, GIST_KEY_PREFIX, ONTOLOGY_KEY_PREFIX, PROFILE_KEY_PREFIX, SESSION_META_PREFIX, STUDY_KEY_PREFIX, USAGE_KEY_PREFIX, reqDone, txDone } from "./db.ts";
import { validateGist, type SessionGist } from "../core/gist.ts";
import { validateProfile, type SessionProfile } from "../core/profile.ts";
import { rootOf } from "../core/root.ts";
import { validateStudySet } from "../core/questions.ts";
import { validateRecord } from "../core/record.ts";
import type { OntologyRecord, StudySet } from "../core/types.ts";
import type { StepUsage } from "../core/usage.ts";

export type UsageStep = "ontology" | "path" | "pathDecision" | "questions";

export interface StoredUsage {
  ontology?: StepUsage;
  path?: StepUsage;
  /** Decision model calls of the learning path's cohesion gate. */
  pathDecision?: StepUsage;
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
  /** null when the session has no saved gist (or the saved one is not valid or belongs to another session). */
  loadGist(sessionId: string): Promise<SessionGist | null>;
  /** Saves the gist next to its session. Returns false (and writes nothing) when the session no longer exists. */
  saveGist(gist: SessionGist): Promise<boolean>;
  /** null when the session has no study questions (or the saved set is not valid). */
  loadStudy(sessionId: string): Promise<StudySet | null>;
  /**
   * Sets cCluster on saved profiles, by session id. Only profiles of sessions that still exist are touched,
   * and only when the number changes. Returns how many were written.
   */
  saveClusters(clusters: ReadonlyMap<string, number>): Promise<number>;
}

interface Row {
  key: string;
  value: unknown;
}

export function createResultsApi(db: IDBDatabase): ResultsApi {
  return {
    async loadOntology(sessionId) {
      const tx = db.transaction(META_STORE, "readonly");
      const meta = tx.objectStore(META_STORE);
      const row = (await reqDone(meta.get(ONTOLOGY_KEY_PREFIX + sessionId))) as Row | undefined;
      if (!row) return null;
      const session = (await reqDone(meta.get(SESSION_META_PREFIX + sessionId))) as { value?: { rootAddress?: string } } | undefined;
      const checked = validateRecord(row.value);
      if (!checked.ok) return { ok: false, reason: checked.reason };
      // A row belongs to its session only when the root addresses are equal as well.
      if (checked.record.sessionId !== sessionId || (session && rootOf(checked.record) !== rootOf(session.value))) {
        return { ok: false, reason: "The saved ontology belongs to another session (session id or root address differs)." };
      }
      return { ok: true, record: checked.record };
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

    async loadGist(sessionId) {
      const tx = db.transaction(META_STORE, "readonly");
      const meta = tx.objectStore(META_STORE);
      const row = (await reqDone(meta.get(GIST_KEY_PREFIX + sessionId))) as Row | undefined;
      if (!row) return null;
      const session = (await reqDone(meta.get(SESSION_META_PREFIX + sessionId))) as { value?: { rootAddress?: string } } | undefined;
      const g = validateGist(row.value, sessionId);
      return g && (!session || rootOf(g) === rootOf(session.value)) ? g : null;
    },

    async saveGist(gist) {
      const valid = validateGist(gist, gist.sessionId);
      if (!valid) throw new Error("The gist was not saved: it is not valid.");
      const tx = db.transaction(META_STORE, "readwrite");
      const done = txDone(tx);
      const meta = tx.objectStore(META_STORE);
      const session = (await reqDone(meta.get(SESSION_META_PREFIX + gist.sessionId))) as { value?: { deleted?: boolean; rootAddress?: string } } | undefined;
      if (!session || session.value?.deleted || rootOf(valid) !== rootOf(session.value)) {
        tx.abort();
        await done.catch(() => undefined);
        return false;
      }
      meta.put({ key: GIST_KEY_PREFIX + gist.sessionId, value: valid } satisfies Row);
      await done;
      return true;
    },

    async loadProfile(sessionId) {
      const tx = db.transaction(META_STORE, "readonly");
      const meta = tx.objectStore(META_STORE);
      const row = (await reqDone(meta.get(PROFILE_KEY_PREFIX + sessionId))) as Row | undefined;
      if (!row) return null;
      const session = (await reqDone(meta.get(SESSION_META_PREFIX + sessionId))) as { value?: { rootAddress?: string } } | undefined;
      const p = validateProfile(row.value, sessionId);
      return p && (!session || rootOf(p) === rootOf(session.value)) ? p : null;
    },

    async listProfiles() {
      const tx = db.transaction(META_STORE, "readonly");
      const meta = tx.objectStore(META_STORE);
      const rows = (await reqDone(meta.getAll(IDBKeyRange.bound(PROFILE_KEY_PREFIX, `${PROFILE_KEY_PREFIX}\uffff`)))) as Row[];
      const sessions = (await reqDone(meta.getAll(IDBKeyRange.bound(SESSION_META_PREFIX, `${SESSION_META_PREFIX}\uffff`)))) as Row[];
      const roots = new Map(sessions.map((r) => [String(r.key).slice(SESSION_META_PREFIX.length), rootOf(r.value as { rootAddress?: string })]));
      return rows
        .map((r) => validateProfile(r.value, String(r.key).slice(PROFILE_KEY_PREFIX.length)))
        .filter((p): p is SessionProfile => p !== null && (!roots.has(p.sessionId) || roots.get(p.sessionId) === rootOf(p)));
    },

    async saveClusters(clusters) {
      if (clusters.size === 0) return 0;
      const tx = db.transaction(META_STORE, "readwrite");
      const done = txDone(tx);
      const meta = tx.objectStore(META_STORE);
      let written = 0;
      for (const [sessionId, cCluster] of clusters) {
        const row = (await reqDone(meta.get(PROFILE_KEY_PREFIX + sessionId))) as Row | undefined;
        const session = (await reqDone(meta.get(SESSION_META_PREFIX + sessionId))) as { value?: { deleted?: boolean } } | undefined;
        const p = row ? validateProfile(row.value, sessionId) : null;
        if (!p || !session || session.value?.deleted || p.cCluster === cCluster) continue;
        meta.put({ key: PROFILE_KEY_PREFIX + sessionId, value: { ...p, cCluster } } satisfies Row);
        written += 1;
      }
      await done;
      return written;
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
      const session = (await reqDone(meta.get(SESSION_META_PREFIX + sessionId))) as { value?: { deleted?: boolean; rootAddress?: string } } | undefined;
      // The same session means the same session id and the same root address.
      const root = rootOf(session?.value);
      const otherPage = (patch.record && rootOf(patch.record) !== root) || (patch.profile && rootOf(patch.profile) !== root);
      if (session && !session.value?.deleted && otherPage) {
        tx.abort();
        await done.catch(() => undefined);
        throw new Error("Not saved: the result belongs to another session (its root address differs).");
      }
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
