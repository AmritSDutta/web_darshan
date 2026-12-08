// Registries for layouts, renderers and features. The Graph tab builds its controls from them,
// so adding an entry here makes it appear without a change to the page.
import type { GraphModel, GraphRenderer, Positions, RenderHandlers } from "./types.ts";

export interface LayoutDef {
  id: string;
  label: string;
  /** Deterministic: the same model gives the same positions. */
  run(model: GraphModel): Positions;
}

export interface RendererDef {
  id: string;
  label: string;
  create(host: HTMLElement, handlers: RenderHandlers): GraphRenderer;
}

export interface FeatureDef {
  id: string;
  label: string;
  default: boolean;
  hint?: string;
}

function makeRegistry<T extends { id: string }>() {
  const items = new Map<string, T>();
  return {
    register(def: T) {
      items.set(def.id, def);
    },
    list: () => [...items.values()],
    get: (id: string) => items.get(id),
  };
}

export const layouts = makeRegistry<LayoutDef>();
export const renderers = makeRegistry<RendererDef>();
export const features = makeRegistry<FeatureDef>();

/** A saved id that is no longer registered falls back to the default (or the first entry). */
export function resolveId(saved: unknown, list: { id: string }[], fallback: string): string {
  if (typeof saved === "string" && list.some((x) => x.id === saved)) return saved;
  return list.some((x) => x.id === fallback) ? fallback : (list[0]?.id ?? fallback);
}

export function resolveFeatures(saved: unknown): Record<string, boolean> {
  const obj = typeof saved === "object" && saved !== null ? (saved as Record<string, unknown>) : {};
  const out: Record<string, boolean> = {};
  for (const f of features.list()) out[f.id] = typeof obj[f.id] === "boolean" ? (obj[f.id] as boolean) : f.default;
  return out;
}
