// Dedicated worker that holds the archive store. RelateDB opens OPFS only in a dedicated worker.
// The engine is imported at run time from dist/relate/, next to this file.
import { createArchiveService, type ArchiveOp } from "./service.ts";
import { ARCHIVE_URI } from "./store.ts";

type Handle = { execute(q: string, p?: string | null): string; free(): void };
interface RelateModule {
  default: (input?: { module_or_path: string }) => Promise<unknown>;
  RelateDb: { new (): Handle; open(uri: string): Promise<Handle> };
}

let relate: RelateModule | null = null;
async function load(): Promise<RelateModule> {
  if (relate) return relate;
  const mod = (await import(/* @vite-ignore */ new URL("./relate/relate.js", import.meta.url).href)) as RelateModule;
  await mod.default({ module_or_path: new URL("./relate/relate_bg.wasm", import.meta.url).href });
  relate = mod;
  return mod;
}

const service = createArchiveService({
  open: async () => (await load()).RelateDb.open(ARCHIVE_URI),
  // Every request opens the store first, so the engine is loaded by the time an import asks for this.
  scratch: () => {
    if (!relate) throw new Error("The graph engine is not loaded.");
    return new relate.RelateDb();
  },
});

self.onmessage = async (event: MessageEvent<{ id: number; req: ArchiveOp }>) => {
  const { id, req } = event.data;
  const reply = await service.handle(req);
  (self as unknown as { postMessage(m: unknown): void }).postMessage({ id, reply });
};
