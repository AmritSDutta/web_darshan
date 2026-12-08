// How the RelateDB engine is loaded. The engine (relate.js, relate_bg.wasm) is copied into dist/relate/ by
// the build and imported at run time on first use, never when a page starts. Every load gets its own module
// instance (a query string makes the URL unique), so a trapped instance can be replaced.

export interface RelateDbHandle {
  execute(query: string, paramsJson?: string | null): string;
  free(): void;
}

export interface EngineModule {
  createDb(): RelateDbHandle;
  isWasmTrap(err: unknown): boolean;
}

/** Loads a fresh engine instance. `generation` differs on every call. */
export type EngineLoader = (generation: number) => Promise<EngineModule>;

interface RelateModule {
  default: (input?: { module_or_path: string }) => Promise<unknown>;
  RelateDb: new () => RelateDbHandle;
}
interface TrapModule {
  isWasmTrap(err: unknown): boolean;
}

/** The loader used in extension pages. */
export const browserEngineLoader: EngineLoader = async (generation) => {
  const base = chrome.runtime.getURL("dist/relate/");
  // A runtime URL keeps esbuild from bundling the engine into the page script.
  const relate = (await import(/* @vite-ignore */ `${base}relate.js?g=${generation}`)) as RelateModule;
  const trap = (await import(/* @vite-ignore */ `${base}trap.js`)) as TrapModule;
  await relate.default({ module_or_path: `${base}relate_bg.wasm` });
  return { createDb: () => new relate.RelateDb(), isWasmTrap: (e) => trap.isWasmTrap(e) };
};
