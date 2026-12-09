// Read-only tools over the current chat session's saved ontology, offered to the side panel's model through
// the extension's tool registry. Results go to the model as TOON; errors as { error }. Neither tool sends
// conversation text anywhere.
import { summaryData } from "../core/summary.ts";
import { encodeToon, toonTable } from "../core/toon.ts";
import type { OntologyRecord } from "../core/types.ts";
import { MirrorError, type OntologyMirror } from "../relate/mirror.ts";
import { findWriteClause } from "../relate/readonly.ts";
import { MIRROR_SCHEMA } from "../relate/schema.ts";
import type { ToolAnnotations, WebMcpTool } from "../../types.ts";
import { pastSearchToon, searchPastSessions, type Candidate } from "../core/past-search.ts";
import { topWords, words, type SessionProfile } from "../core/profile.ts";
import type { PastSettings } from "../past-settings.ts";
import { PROMPT_PARTS } from "../../prompts/index.ts";

export const QUERY_TOOL = "darshan_kgraph_query";
export const SUMMARY_TOOL = "darshan_kgraph_ontology_summary";
export const PAST_TOOL = "darshan_kgraph_search_past_sessions";
export const NO_ONTOLOGY = "no ontology for this session";

export const QUERY_LIMITS = Object.freeze({ maxQuery: 2000, maxRows: 100, maxChars: 12000 });

const READ_ONLY: ToolAnnotations = { readOnlyHint: true };

export const PAST_TOOL_DEF: WebMcpTool = {
  name: PAST_TOOL,
  description:
    "Find earlier chat sessions on similar topics, by comparing the top words of this session with those of other saved sessions " +
    "(Jaccard similarity, no embeddings). When this session belongs to a session cluster, only sessions of the same cluster are returned. Returns up to 5 matches as TOON, each with its title, score, shared words, date, learning path " +
    "and part of its ontology. Pass an optional query to put its words first. Use it when the learner refers to something discussed before.",
  inputSchema: {
    type: "object",
    properties: { query: { type: "string", description: "Optional words to search for, put before this session's own words.", maxLength: 300 } },
    additionalProperties: false,
  },
  annotations: READ_ONLY,
};

/** The tools for the current chat session: the two ontology tools when it has an ontology, past-session search when other sessions exist. */
export function getKgraphTools({ hasOntology = true, hasPast = false }: { hasOntology?: boolean; hasPast?: boolean } = {}): WebMcpTool[] {
  return [...(hasOntology ? ontologyTools() : []), ...(hasPast ? [PAST_TOOL_DEF] : [])];
}

function ontologyTools(): WebMcpTool[] {
  return [
    {
      name: SUMMARY_TOOL,
      description:
        "Summary of the ontology built from this chat session: main topic, discussed topics, covered, missed prior and next topics, " +
        "general knowledge topics, the learning path and key relations. Returned as TOON. Use it to see what the learner covered " +
        "and what to test or teach next. Takes no arguments.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: READ_ONLY,
    },
    {
      name: QUERY_TOOL,
      description:
        "Run one read-only openCypher query over this chat session's ontology graph. Write clauses are refused. Results come back " +
        `as a TOON table (rows[N]{columns}: then one row per line), at most ${QUERY_LIMITS.maxRows} rows. Schema:\n${MIRROR_SCHEMA}\n` +
        "Example: MATCH (a:Term)-[:REQUIRES]->(b:Term) RETURN a.label AS topic, b.label AS needs",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "One openCypher read statement.", maxLength: QUERY_LIMITS.maxQuery },
          params: { type: "object", description: "Optional query parameters, used as $name in the query." },
        },
        required: ["query"],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
    },
  ];
}

export function isKgraphTool(name: string): boolean {
  return name === QUERY_TOOL || name === SUMMARY_TOOL || name === PAST_TOOL;
}

export interface KgraphSession {
  sessionId: string;
  title: string;
  record: OntologyRecord | null;
}

/** Engine values (nodes, relationships, paths) become plain property maps before they are written as cells. */
export function plainValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plainValue);
  if (typeof v === "object" && v !== null) {
    const o = v as Record<string, unknown>;
    if (o.kind === "node" && typeof o.properties === "object") return o.properties;
    if (o.kind === "relationship" && typeof o.properties === "object") return { type: o.type, ...(o.properties as object) };
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, plainValue(x)]));
  }
  return v;
}

/** Rows as a TOON table, cut to the row and size limits with a note. */
export function rowsToToon(columns: string[], rows: Record<string, unknown>[]): string {
  const plain = rows.slice(0, QUERY_LIMITS.maxRows).map((r) => Object.fromEntries(columns.map((c) => [c, plainValue(r[c])])));
  let shown = plain.length;
  let text = toonTable("rows", columns, plain);
  while (text.length > QUERY_LIMITS.maxChars && shown > 1) {
    shown = Math.max(1, Math.floor(shown / 2));
    text = toonTable("rows", columns, plain.slice(0, shown));
  }
  if (shown < rows.length) text += `\nnote: showing ${shown} of ${rows.length} rows; narrow the query or add LIMIT`;
  return text;
}

export interface PastSearchDeps {
  /** The current session's id, profile and saved ontology. */
  current: () => Promise<{ sessionId: string | null; rootAddress?: string; profile: SessionProfile | null; record: OntologyRecord | null }>;
  live: () => Promise<Candidate[]>;
  /** Archived sessions (deleted sessions kept in the archive). Absent until the archive exists. */
  archived?: () => Promise<Candidate[]>;
  settings: () => Promise<PastSettings>;
}

export interface KgraphToolDeps {
  /** The current chat session and its saved ontology, read when the tool runs. */
  getSession: () => Promise<KgraphSession | null>;
  mirror: Pick<OntologyMirror, "ensure" | "query">;
  past?: PastSearchDeps;
}

export async function executePastSearch(args: unknown, deps: PastSearchDeps): Promise<string | { error: string }> {
  const a = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
  const query = typeof a.query === "string" ? a.query.slice(0, 300) : "";
  const [current, settings] = await Promise.all([deps.current(), deps.settings()]);
  const own = current.profile?.topWords ?? (current.record ? topWords(current.record, []) : []);
  if (own.length === 0 && !words(query).length) {
    return encodeToon({ result: "this session has no profile yet; build its ontology on the Sessions tab, or pass a query" });
  }
  const [live, archived] = await Promise.all([deps.live(), settings.enabled && deps.archived ? deps.archived().catch(() => []) : Promise.resolve([])]);
  const result = await searchPastSessions({ current: current.sessionId ? { sessionId: current.sessionId, rootAddress: current.rootAddress ?? "" } : null, currentWords: own, ...(current.profile?.cCluster !== undefined ? { currentCluster: current.profile.cCluster } : {}), query, live, archived, includeArchived: settings.enabled, threshold: settings.threshold });
  return pastSearchToon(result, settings.threshold);
}

export async function executeKgraphTool(name: string, args: unknown, deps: KgraphToolDeps): Promise<string | { error: string }> {
  if (name === PAST_TOOL) return deps.past ? executePastSearch(args, deps.past) : { error: "Past-session search is not available." };
  const session = await deps.getSession();
  if (!session?.record || session.record.topics.length === 0) return encodeToon({ result: NO_ONTOLOGY });
  const record = session.record;

  if (name === SUMMARY_TOOL) return encodeToon({ ontologySummary: summaryData(record) });

  if (name !== QUERY_TOOL) return { error: `Unknown tool: ${name}` };
  const a = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
  const query = typeof a.query === "string" ? a.query.trim() : "";
  if (!query) return { error: 'Give "query" as one openCypher read statement.' };
  if (query.length > QUERY_LIMITS.maxQuery) return { error: `The query is longer than ${QUERY_LIMITS.maxQuery} characters.` };
  const params = typeof a.params === "object" && a.params !== null && !Array.isArray(a.params) ? (a.params as Record<string, unknown>) : {};
  const write = findWriteClause(query);
  if (write) return { error: `This tool is read-only: the query contains ${write}.` };
  try {
    await deps.mirror.ensure(record, session.title);
    const result = await deps.mirror.query(query, params);
    if (result.wrote) return { error: "This tool is read-only: the query changed the graph, so it was undone and refused." };
    return rowsToToon(result.columns, result.rows);
  } catch (error) {
    if (error instanceof MirrorError) return { error: error.message };
    return { error: `The query failed: ${error instanceof Error ? error.message : "unknown error"}` };
  }
}

/** The "Session Ontology Context" block appended to the chat system prompt (extension/prompts/parts/ontology-context.md), in TOON. */
export function ontologyContextBlock(record: OntologyRecord): string[] {
  const summary = encodeToon({ ontologySummary: summaryData(record) });
  return PROMPT_PARTS.ontologyContext
    .trim()
    .split("\n")
    .map((line) => (line.trim() === "{summary}" ? summary : line));
}
