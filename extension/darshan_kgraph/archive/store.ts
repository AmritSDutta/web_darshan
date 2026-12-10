// The archive of deleted sessions: a RelateDB store (opfs://darshan_kgraph_v1, opened in a dedicated worker).
// These functions work on any engine handle, so they run the same on the OPFS store, on an in-memory store
// (tests) and on the isolated store an import is checked in.
//
// A session is identified by its session id and its root address together (nodes written before the root
// address existed have no rootAddress property and count as root address "").
// Schema (all tagged with sessionId and rootAddress):
//   (:Session {sessionId, rootAddress, title, writtenAt, archivedAt, topWords, record, cCluster?})  record is the OntologyRecord JSON;
//   cCluster is the session cluster number (local only: it is not exported)
//   (:Term {id, sessionId, rootAddress, label, definition, origin, status, onPath, cDegree, cCloseness, cBetweenness, cProbeScore})  the four centralities are rounded to 4 decimals
//   (:Term)-[:IN_SESSION]->(:Session), the typed relations and (:Term)-[:LEADS_TO {step}]->(:Term)
//   (:ImportJournal {startedAt, entries})  only while an import runs
// There are no embedding fields.
import { validateRecord } from "../core/record.ts";
import { rootOf, sessionKey } from "../core/root.ts";
import { isClusterNumber, validateProfile, type SessionProfile } from "../core/profile.ts";
import { RELATION_TYPES, type OntologyRecord } from "../core/types.ts";
import { topicMetrics } from "../core/centrality.ts";
import { REL_NAME } from "../relate/schema.ts";
import { cypherLiteral, cypherMap } from "./cypher.ts";

export const ARCHIVE_NAME = "darshan_kgraph_v1";
export const ARCHIVE_URI = `opfs://${ARCHIVE_NAME}`;
export const EXPORT_FORMAT = "darshan-kgraph-relatedb v1";
export const MAX_IMPORT_SESSIONS = 200;
export const MAX_ARCHIVE_IMPORT_BYTES = 2 * 1024 * 1024;

export interface Db {
  execute(query: string, paramsJson?: string | null): string;
}

export class ArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArchiveError";
  }
}

export interface ArchiveEntry {
  profile: SessionProfile;
  record: OntologyRecord;
  archivedAt: number;
}

export interface ArchivedSummary {
  sessionId: string;
  rootAddress: string;
  title: string;
  writtenAt: number;
  archivedAt: number;
  topWords: string[];
  topicCount: number;
  cCluster?: number;
}

/** "kept": the archive already held the session (same session id and root address) and was left as it is. */
export type ImportOutcome = "added" | "kept";

export interface ImportReport {
  sessions: { sessionId: string; rootAddress: string; title: string; outcome: ImportOutcome; reason?: string }[];
}

interface Envelope {
  rows?: Record<string, unknown>[];
  error?: string | null;
}

export function run(db: Db, query: string, params: Record<string, unknown> = {}): Record<string, unknown>[] {
  const env = JSON.parse(db.execute(query, JSON.stringify(params))) as Envelope;
  if (env.error) throw new ArchiveError(env.error);
  return env.rows ?? [];
}

const props = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

// The centralities are computed from the record, so they stay true; four decimals keep the file readable.
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

function termRows(record: OntologyRecord) {
  const metrics = new Map(topicMetrics(record).map((m) => [m.id, m]));
  return record.topics.map((t) => {
    const m = metrics.get(t.id);
    return props({
      id: t.id, sessionId: record.sessionId, rootAddress: rootOf(record), label: t.label, definition: t.definition, origin: t.origin, status: t.status, onPath: t.onPath,
      cDegree: m && round4(m.cDegree), cCloseness: m && round4(m.cCloseness), cBetweenness: m && round4(m.cBetweenness), cProbeScore: m && round4(m.cProbeScore),
    });
  });
}

function sessionProps(e: ArchiveEntry) {
  return {
    ...exportProps(e),
    ...(e.profile.cCluster !== undefined ? { cCluster: e.profile.cCluster } : {}),
  };
}

/** The :Session properties an export carries. Cluster numbers are local to this archive and are left out. */
function exportProps(e: ArchiveEntry) {
  return {
    sessionId: e.record.sessionId,
    rootAddress: rootOf(e.record),
    title: e.profile.title,
    writtenAt: e.profile.writtenAt,
    archivedAt: e.archivedAt,
    topWords: e.profile.topWords,
    record: JSON.stringify(e.record),
  };
}

const PAIR = (v: string) => `${v}.sessionId = $id AND coalesce(${v}.rootAddress, '') = $root`;

export function removeSession(db: Db, sessionId: string, rootAddress = ""): void {
  run(db, `MATCH (t:Term) WHERE ${PAIR("t")} DETACH DELETE t`, { id: sessionId, root: rootAddress });
  run(db, `MATCH (s:Session) WHERE ${PAIR("s")} DETACH DELETE s`, { id: sessionId, root: rootAddress });
}

/** Writes one session, replacing what the archive had for it. Each statement binds its own nodes. */
export function writeSession(db: Db, e: ArchiveEntry): void {
  const sid = e.record.sessionId;
  const root = rootOf(e.record);
  // A profile and a record belong together only when both their session ids and their root addresses are equal.
  if (e.profile.sessionId !== sid || rootOf(e.profile) !== root) {
    throw new ArchiveError(`The profile and the ontology of ${sid} belong to different sessions (session id or root address differs).`);
  }
  removeSession(db, sid, root);
  run(db, "CREATE (s:Session $props)", { props: sessionProps(e) });
  run(db, "UNWIND $rows AS row CREATE (t:Term) SET t = row", { rows: termRows(e.record) });
  run(db, "MATCH (t:Term {sessionId: $id, rootAddress: $root}), (s:Session {sessionId: $id, rootAddress: $root}) CREATE (t)-[:IN_SESSION]->(s)", { id: sid, root });
  for (const type of RELATION_TYPES) {
    const rows = e.record.relations.filter((r) => r.type === type).map((r) => ({ from: r.from, to: r.to, origin: r.origin, evidence: r.evidence }));
    if (!rows.length) continue;
    run(db, `UNWIND $rows AS row MATCH (a:Term {id: row.from, sessionId: $id, rootAddress: $root}), (b:Term {id: row.to, sessionId: $id, rootAddress: $root}) CREATE (a)-[:${REL_NAME[type]} {origin: row.origin, evidence: row.evidence, sessionId: $id}]->(b)`, { rows, id: sid, root });
  }
  const steps = (e.record.path?.steps ?? []).map((s, i) => ({ from: s.from, to: s.to, step: i + 1 }));
  if (steps.length) {
    run(db, `UNWIND $rows AS row MATCH (a:Term {id: row.from, sessionId: $id, rootAddress: $root}), (b:Term {id: row.to, sessionId: $id, rootAddress: $root}) CREATE (a)-[:${REL_NAME.LEADS_TO} {step: row.step, sessionId: $id}]->(b)`, { rows: steps, id: sid, root });
  }
}

function summaryOf(p: Record<string, unknown>): ArchivedSummary | null {
  if (typeof p.sessionId !== "string" || typeof p.title !== "string" || typeof p.writtenAt !== "number") return null;
  const topWords = Array.isArray(p.topWords) ? p.topWords.filter((w): w is string => typeof w === "string") : [];
  return { sessionId: p.sessionId, rootAddress: typeof p.rootAddress === "string" ? p.rootAddress : "", title: p.title, writtenAt: p.writtenAt, archivedAt: typeof p.archivedAt === "number" ? p.archivedAt : p.writtenAt, topWords, topicCount: typeof p.topicCount === "number" ? p.topicCount : 0, ...(isClusterNumber(p.cCluster) ? { cCluster: p.cCluster } : {}) };
}

export function listSessions(db: Db): ArchivedSummary[] {
  const rows = run(
    db,
    "MATCH (s:Session) OPTIONAL MATCH (t:Term)-[:IN_SESSION]->(s) RETURN s.sessionId AS sessionId, coalesce(s.rootAddress, '') AS rootAddress, s.title AS title, s.writtenAt AS writtenAt, s.archivedAt AS archivedAt, s.topWords AS topWords, s.cCluster AS cCluster, count(t) AS topicCount",
  );
  return rows.map(summaryOf).filter((x): x is ArchivedSummary => x !== null).sort((a, b) => b.archivedAt - a.archivedAt);
}

/** Sets cCluster on archived sessions (session id and root address together). Unknown sessions are skipped. */
export function setClusters(db: Db, rows: { sessionId: string; rootAddress: string; cCluster: number }[]): number {
  const valid = rows.filter((r) => typeof r.sessionId === "string" && typeof r.rootAddress === "string" && isClusterNumber(r.cCluster));
  if (!valid.length) return 0;
  const out = run(db, "UNWIND $rows AS r MATCH (s:Session) WHERE s.sessionId = r.sessionId AND coalesce(s.rootAddress, '') = r.rootAddress SET s.cCluster = r.cCluster RETURN count(s) AS n", { rows: valid });
  return Number(out[0]?.n ?? 0);
}

export function countSessions(db: Db): number {
  const rows = run(db, "MATCH (s:Session) RETURN count(s) AS n");
  return Number(rows[0]?.n ?? 0);
}

/** The archived record of a session, validated; an invalid one is reported, never drawn. */
export function loadRecord(db: Db, sessionId: string, rootAddress = ""): { ok: true; record: OntologyRecord } | { ok: false; reason: string } | null {
  const rows = run(db, `MATCH (s:Session) WHERE ${PAIR("s")} RETURN s.record AS record`, { id: sessionId, root: rootAddress });
  if (!rows.length) return null;
  let data: unknown;
  try {
    data = JSON.parse(String(rows[0]!.record));
  } catch {
    return { ok: false, reason: "The archived ontology is not valid JSON." };
  }
  const checked = validateRecord(data);
  if (!checked.ok) return { ok: false, reason: checked.reason };
  if (checked.record.sessionId !== sessionId || rootOf(checked.record) !== rootAddress) return { ok: false, reason: "The archived ontology belongs to another session." };
  return { ok: true, record: checked.record };
}

function loadEntry(db: Db, sessionId: string, rootAddress = ""): ArchiveEntry | null {
  const rows = run(db, `MATCH (s:Session) WHERE ${PAIR("s")} RETURN properties(s) AS p`, { id: sessionId, root: rootAddress });
  if (!rows.length) return null;
  const p = rows[0]!.p as Record<string, unknown>;
  const loaded = loadRecord(db, sessionId, rootAddress);
  const profile = validateProfile({ version: 1, sessionId, ...(rootAddress ? { rootAddress } : {}), title: p.title, writtenAt: p.writtenAt, topWords: p.topWords, ...(isClusterNumber(p.cCluster) ? { cCluster: p.cCluster } : {}) }, sessionId);
  if (!loaded || !loaded.ok || !profile) return null;
  return { profile, record: loaded.record, archivedAt: typeof p.archivedAt === "number" ? p.archivedAt : profile.writtenAt };
}

/** Removes archived sessions archived before `cutoff`. Returns how many are left. Nothing else is removed. */
export function pruneOlderThan(db: Db, cutoff: number): { removed: number; remaining: number } {
  const old = run(db, "MATCH (s:Session) WHERE s.archivedAt < $cutoff RETURN s.sessionId AS id, coalesce(s.rootAddress, '') AS root", { cutoff });
  for (const r of old) removeSession(db, String(r.id), String(r.root));
  return { removed: old.length, remaining: countSessions(db) };
}

// --- Export -------------------------------------------------------------------------------------------------

function exportStatements(e: ArchiveEntry): string[] {
  const sid = e.record.sessionId;
  const root = rootOf(e.record);
  const out = [`CREATE (:Session ${cypherMap(exportProps(e))});`];
  for (const row of termRows(e.record)) out.push(`CREATE (:Term ${cypherMap(row)});`);
  const pair = `sessionId: ${cypherLiteral(sid)}, rootAddress: ${cypherLiteral(root)}`;
  const term = (id: string, v: string) => `(${v}:Term {id: ${cypherLiteral(id)}, ${pair}})`;
  for (const t of e.record.topics) out.push(`MATCH ${term(t.id, "t")}, (s:Session {${pair}}) CREATE (t)-[:IN_SESSION]->(s);`);
  for (const r of e.record.relations) {
    out.push(`MATCH ${term(r.from, "a")}, ${term(r.to, "b")} CREATE (a)-[:${REL_NAME[r.type]} ${cypherMap({ origin: r.origin, evidence: r.evidence, sessionId: sid })}]->(b);`);
  }
  (e.record.path?.steps ?? []).forEach((s, i) => {
    out.push(`MATCH ${term(s.from, "a")}, ${term(s.to, "b")} CREATE (a)-[:${REL_NAME.LEADS_TO} ${cypherMap({ step: i + 1, sessionId: sid })}]->(b);`);
  });
  return out;
}

/** Every archived session as a UTF-8 Cypher script: `//` header lines, then one literal-only statement per line. */
export function exportScript(db: Db, now: Date): { text: string; sessions: number } {
  const entries = listSessions(db)
    .map((s) => loadEntry(db, s.sessionId, s.rootAddress))
    .filter((x): x is ArchiveEntry => x !== null)
    .sort((a, b) => sessionKey(a.record).localeCompare(sessionKey(b.record)));
  const lines = [
    "// app: Web Darshan",
    `// format: ${EXPORT_FORMAT}`,
    `// date: ${now.toISOString().slice(0, 10)}`,
    `// sessions: ${entries.length}`,
    ...entries.flatMap(exportStatements),
  ];
  return { text: `${lines.join("\n")}\n`, sessions: entries.length };
}

export function exportFileName(now: Date): string {
  return `darshan_kgraph_relatedb_${now.toISOString().slice(0, 10)}.cypher`;
}

// --- Import -------------------------------------------------------------------------------------------------

const MISSING_HEADER = `The file has no "${EXPORT_FORMAT}" header. Only files exported from this archive can be imported.`;

/** Checks a script in an empty, isolated store. Returns the sessions it holds, or throws ArchiveError naming the problem. */
export function checkImportScript(text: string, scratch: Db): ArchiveEntry[] {
  const lines = text.split(/\r?\n/);
  const header = [];
  let i = 0;
  while (i < lines.length && (lines[i]!.startsWith("//") || lines[i]!.trim() === "")) header.push(lines[i++]!.trim());
  if (!header.includes(`// format: ${EXPORT_FORMAT}`)) throw new ArchiveError(MISSING_HEADER);

  let n = 0;
  for (; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith("//")) continue;
    n += 1;
    if (!line.endsWith(";")) throw new ArchiveError(`Statement ${n} does not end with ";".`);
    const env = JSON.parse(scratch.execute(line.slice(0, -1), null)) as Envelope;
    if (env.error) throw new ArchiveError(`Statement ${n} failed: ${env.error}`);
  }

  const raw = run(scratch, "MATCH (s:Session) RETURN properties(s) AS p").map((r) => r.p as Record<string, unknown>);
  if (raw.length === 0) throw new ArchiveError("The file has no sessions.");
  if (raw.length > MAX_IMPORT_SESSIONS) throw new ArchiveError(`The file has more than ${MAX_IMPORT_SESSIONS} sessions.`);
  // A session is its session id and root address together.
  const pairOf = (p: Record<string, unknown>) => sessionKey({ sessionId: String(p.sessionId ?? ""), rootAddress: typeof p.rootAddress === "string" ? p.rootAddress : "" });
  const keys = raw.map(pairOf);
  const dupAt = keys.findIndex((k, n) => keys.indexOf(k) !== n);
  if (dupAt >= 0) throw new ArchiveError(`The file has session ${String(raw[dupAt]!.sessionId)} more than once.`);

  const entries: ArchiveEntry[] = [];
  for (const p of raw) {
    const sid = String(p.sessionId ?? "");
    const root = p.rootAddress;
    const profile = validateProfile({ version: 1, sessionId: sid, ...(root !== undefined && root !== "" ? { rootAddress: root } : {}), title: p.title, writtenAt: p.writtenAt, topWords: p.topWords }, sid);
    if (!sid || !profile) throw new ArchiveError(`Session ${sid || "(no id)"} has an invalid profile.`);
    let data: unknown;
    try {
      data = JSON.parse(String(p.record));
    } catch {
      throw new ArchiveError(`Session ${sid} has an invalid ontology: not JSON.`);
    }
    const checked = validateRecord(data);
    if (!checked.ok) throw new ArchiveError(`Session ${sid} has an invalid ontology: ${checked.reason}`);
    if (checked.record.sessionId !== sid) throw new ArchiveError(`Session ${sid} has an invalid ontology: it belongs to another session.`);
    if (rootOf(checked.record) !== rootOf(profile)) throw new ArchiveError(`Session ${sid} has a profile and an ontology with different root addresses.`);
    entries.push({ profile, record: checked.record, archivedAt: typeof p.archivedAt === "number" ? p.archivedAt : profile.writtenAt });
  }

  const others = Number(run(scratch, "MATCH (n) WHERE NOT n:Session AND NOT n:Term RETURN count(n) AS n")[0]?.n ?? 0);
  if (others > 0) throw new ArchiveError("The file has nodes that are not sessions or topics.");
  const listed = new Set(keys);
  const terms = run(scratch, "MATCH (t:Term) RETURN DISTINCT t.sessionId AS sessionId, coalesce(t.rootAddress, '') AS rootAddress");
  if (terms.some((t) => !listed.has(pairOf(t)))) throw new ArchiveError("The file has topics that belong to no listed session.");
  return entries;
}

/** A session written by an import; undone by removing it again. Kept sessions are never touched, so they need no entry. */
interface JournalEntry {
  sessionId: string;
  rootAddress?: string;
  previous: ArchiveEntry | null;
}

function restore(db: Db, entries: JournalEntry[]): void {
  for (const e of entries) {
    removeSession(db, e.sessionId, e.rootAddress ?? "");
    if (e.previous) writeSession(db, e.previous);
  }
  run(db, "MATCH (j:ImportJournal) DETACH DELETE j");
}

/** Undoes an import that was cut off (timeout, closed browser). Run when the archive opens. Returns true when it undid one. */
export function recoverJournal(db: Db): boolean {
  const rows = run(db, "MATCH (j:ImportJournal) RETURN j.entries AS entries");
  if (!rows.length) return false;
  const entries = rows.flatMap((r) => {
    try {
      return JSON.parse(String(r.entries)) as JournalEntry[];
    } catch {
      return [];
    }
  });
  restore(db, entries);
  return true;
}

/**
 * Imports a checked script, all or nothing. A session the archive already holds (same session id and root
 * address) is kept exactly as it is and the imported copy is discarded; only new sessions are written. Relate
 * has no transactions, so the new sessions are listed in a hidden :ImportJournal node first; any error removes
 * them at once, and a cut-off import is undone on the next open.
 */
export function importScript(db: Db, text: string, now: number, scratch: Db): ImportReport {
  const incoming = checkImportScript(text, scratch);
  const plan: { entry: ArchiveEntry; outcome: ImportOutcome; reason?: string }[] = [];
  for (const e of incoming) {
    const existing = loadEntry(db, e.record.sessionId, rootOf(e.record));
    const held = existing !== null || run(db, `MATCH (s:Session) WHERE ${PAIR("s")} RETURN count(s) AS n`, { id: e.record.sessionId, root: rootOf(e.record) })[0]?.n !== 0;
    if (held) plan.push({ entry: existing ?? e, outcome: "kept", reason: "the archive already holds this session" });
    else plan.push({ entry: { ...e, archivedAt: now }, outcome: "added" });
  }
  const added = plan.filter((p) => p.outcome === "added");
  const journal: JournalEntry[] = added.map((p) => ({ sessionId: p.entry.record.sessionId, rootAddress: rootOf(p.entry.record), previous: null }));

  run(db, "CREATE (j:ImportJournal $props)", { props: { startedAt: now, entries: JSON.stringify(journal) } });
  try {
    for (const p of added) writeSession(db, p.entry);
    run(db, "MATCH (j:ImportJournal) DETACH DELETE j");
  } catch (error) {
    restore(db, journal);
    throw error instanceof ArchiveError ? error : new ArchiveError(`The import failed and was undone: ${error instanceof Error ? error.message : "error"}`);
  }
  return {
    sessions: plan.map((p) => ({ sessionId: p.entry.record.sessionId, rootAddress: rootOf(p.entry.record), title: p.entry.profile.title, outcome: p.outcome, ...(p.reason ? { reason: p.reason } : {}) })),
  };
}
