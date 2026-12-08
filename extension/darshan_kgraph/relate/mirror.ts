// The in-memory RelateDB mirror of one session's saved ontology. The saved OntologyRecord stays the source of
// truth: the mirror is rebuilt from it whenever the session or the record changes, after a write slipped
// through, and after a WebAssembly trap.
import type { OntologyRecord } from "../core/types.ts";
import type { EngineLoader, EngineModule, RelateDbHandle } from "./engine.ts";
import { seedStatements } from "./schema.ts";
import { statsShowWrite } from "./readonly.ts";

export interface QueryRows {
  columns: string[];
  rows: Record<string, unknown>[];
  wrote: boolean;
}

export class MirrorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MirrorError";
  }
}

interface Envelope {
  columns?: string[];
  rows?: Record<string, unknown>[];
  stats?: unknown;
  error?: string | null;
}

export class OntologyMirror {
  private engine: EngineModule | null = null;
  private db: RelateDbHandle | null = null;
  private generation = 0;
  private seededKey = "";
  private seeded: { record: OntologyRecord; title: string } | null = null;
  private loader: EngineLoader;

  constructor(loader: EngineLoader) {
    this.loader = loader;
  }

  /** Makes the mirror match the record. Cheap when it already does. */
  async ensure(record: OntologyRecord, title: string): Promise<void> {
    const key = `${record.sessionId}\u0000${record.updatedAt}\u0000${record.topics.length}\u0000${record.relations.length}\u0000${record.path?.steps.length ?? 0}\u0000${title}`;
    if (this.db && key === this.seededKey) return;
    await this.seed(record, title);
    this.seededKey = key;
  }

  /** Runs one read statement. Engine errors become MirrorError with the engine's text. */
  async query(cypher: string, params: Record<string, unknown> = {}): Promise<QueryRows> {
    const env = await this.run(cypher, params, true);
    const wrote = statsShowWrite(env.stats);
    if (wrote && this.seeded) {
      // The mirror has no transactions: undo by rebuilding it from the saved record.
      await this.seed(this.seeded.record, this.seeded.title);
    }
    return { columns: env.columns ?? [], rows: env.rows ?? [], wrote };
  }

  /** Drops the engine (for tests and when the page goes away). */
  dispose(): void {
    try {
      this.db?.free();
    } catch {
      /* already gone */
    }
    this.db = null;
    this.engine = null;
    this.seededKey = "";
  }

  private async seed(record: OntologyRecord, title: string): Promise<void> {
    this.seeded = { record, title };
    for (const st of seedStatements(record, title)) {
      const env = await this.run(st.query, st.params, false);
      if (env.error) throw new MirrorError(`Could not build the graph mirror: ${env.error}`);
    }
  }

  private async open(): Promise<RelateDbHandle> {
    if (this.db) return this.db;
    this.generation += 1;
    this.engine = await this.loader(this.generation);
    this.db = this.engine.createDb();
    return this.db;
  }

  private async run(cypher: string, params: Record<string, unknown>, retryOnTrap: boolean): Promise<Envelope> {
    const db = await this.open();
    let text: string;
    try {
      text = db.execute(cypher, JSON.stringify(params));
    } catch (error) {
      if (this.engine?.isWasmTrap(error)) {
        // The instance is dead: load a new one, rebuild from the record, and try once more.
        this.dispose();
        if (retryOnTrap && this.seeded) {
          const { record, title } = this.seeded;
          await this.seed(record, title);
          return this.run(cypher, params, false);
        }
        throw new MirrorError("The graph engine stopped and was restarted. Try the query again.");
      }
      throw error;
    }
    const env = JSON.parse(text) as Envelope;
    if (env.error) throw new MirrorError(env.error);
    return env;
  }
}
