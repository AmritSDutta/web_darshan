// Result normalization, size caps, and argument validation for web tools.

import type { ExtensionSettings, WebMcpTool } from "../types.ts";

export const TRUNCATION_MARKER = " …[truncated]";
export const DEFAULT_MAX_RESULTS = 5;
export const MAX_RESULTS_LIMIT = 10;
export const MAX_FIELD_CHARS = 2000;
export const MAX_RESULT_CHARS = 12000;

export type WebToolArgs = Record<string, unknown>;

export interface IntegrationTestResult {
  ok: boolean;
  latencyMs: number;
  detail: string;
}

export interface WebIntegrationModule {
  id: string;
  label: string;
  isConfigured(settings?: Partial<ExtensionSettings>): boolean;
  listTools(settings?: Partial<ExtensionSettings>): WebMcpTool[];
  execute(name: string, args: WebToolArgs, settings: Partial<ExtensionSettings>): Promise<unknown>;
  testConnection(settings: Partial<ExtensionSettings>): Promise<IntegrationTestResult>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function truncateText(value: unknown, max = MAX_FIELD_CHARS): string {
  const text = typeof value === "string" ? value : value == null ? "" : String(value);
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - TRUNCATION_MARKER.length)) + TRUNCATION_MARKER;
}

export function resolveMaxResults(settings: Partial<ExtensionSettings> | undefined): number {
  const n = Number(settings?.maxWebResults);
  if (!Number.isFinite(n)) return DEFAULT_MAX_RESULTS;
  return Math.min(MAX_RESULTS_LIMIT, Math.max(1, Math.floor(n)));
}

export function normalizeResults(
  results: unknown[],
  { maxResults = DEFAULT_MAX_RESULTS, maxChars = MAX_RESULT_CHARS }: { maxResults?: number; maxChars?: number } = {},
): unknown[] {
  const limit = Math.min(MAX_RESULTS_LIMIT, Math.max(1, Math.floor(Number(maxResults)) || DEFAULT_MAX_RESULTS));
  const out: Array<Record<string, unknown>> = [];
  for (const item of Array.isArray(results) ? results : []) {
    if (out.length >= limit) break;
    if (!isObject(item) || typeof item.url !== "string" || !item.url) continue;
    const entry: Record<string, unknown> = { title: truncateText(item.title, 300), url: item.url };
    if ("snippet" in item) entry.snippet = truncateText(item.snippet);
    if ("score" in item && typeof item.score === "number" && Number.isFinite(item.score)) entry.score = item.score;
    if (typeof item.content === "string") entry.content = truncateText(item.content);
    out.push(entry);
  }
  return limitResult(out, { maxChars });
}

function longestString(node: unknown, path: Array<string | number> = []): { path: Array<string | number>; length: number } | null {
  let best: { path: Array<string | number>; length: number } | null = null;
  const visit = (value: unknown, here: Array<string | number>) => {
    if (typeof value === "string") {
      if (!best || value.length > best.length) best = { path: here, length: value.length };
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, [...here, index]));
    } else if (isObject(value)) {
      for (const [key, item] of Object.entries(value)) visit(item, [...here, key]);
    }
  };
  visit(node, path);
  return best;
}

function setAt(root: unknown, path: Array<string | number>, value: unknown): void {
  let node: unknown = root;
  for (let i = 0; i < path.length - 1; i++) {
    node = (node as Record<string | number, unknown>)[path[i]!];
  }
  (node as Record<string | number, unknown>)[path[path.length - 1]!] = value;
}

function getAt(root: unknown, path: Array<string | number>): unknown {
  return path.reduce<unknown>((node, key) => (node as Record<string | number, unknown>)?.[key], root);
}

export function limitResult<T = unknown>(result: T, { maxChars = MAX_RESULT_CHARS }: { maxChars?: number } = {}): T {
  const out = JSON.parse(JSON.stringify(result ?? null)) as unknown;
  const size = () => JSON.stringify(out).length;
  const list = (): unknown[] | null => {
    if (Array.isArray(out)) return out;
    if (isObject(out) && Array.isArray(out.results)) return out.results;
    return null;
  };
  for (let guard = 0; guard < 200 && size() > maxChars; guard++) {
    const entries = list();
    if (entries && entries.length > 1) {
      entries.pop();
      continue;
    }
    const longest = longestString(out);
    if (!longest || longest.length <= TRUNCATION_MARKER.length) break;
    const overflow = size() - maxChars;
    const current = getAt(out, longest.path);
    const currentLength = typeof current === "string" ? current.length : 0;
    setAt(out, longest.path, truncateText(current, Math.max(TRUNCATION_MARKER.length, currentLength - overflow)));
  }
  return out as T;
}

export function requireString(value: unknown, name: string, { max = 2000 }: { max?: number } = {}): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${name} is required and must be a non-empty string.`);
  if (value.length > max) throw new Error(`${name} must be at most ${max} characters.`);
  return value.trim();
}

export function optionalInteger(value: unknown, name: string, { min, max, fallback }: { min: number; max: number; fallback: number }): number {
  if (value === undefined || value === null) return fallback;
  const num = value as number;
  if (!Number.isInteger(num) || num < min || num > max) throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return num;
}

export function optionalEnum<T extends string>(value: unknown, name: string, allowed: readonly T[] | T[], fallback: T | undefined): T | undefined {
  if (value === undefined || value === null) return fallback;
  if (!allowed.includes(value as T)) throw new Error(`${name} must be one of: ${allowed.join(", ")}.`);
  return value as T;
}

export function optionalBoolean(value: unknown, name: string, fallback = false): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new Error(`${name} must be a boolean.`);
  return value;
}

export function requireObject(value: unknown, name = "arguments"): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name} must be an object.`);
  return value as Record<string, unknown>;
}

export const READ_ONLY_ANNOTATIONS = Object.freeze({ readOnlyHint: true, consequentialHint: false });

export async function timed(fn: () => Promise<string> | string): Promise<IntegrationTestResult> {
  const start = Date.now();
  try {
    const detail = await fn();
    return { ok: true, latencyMs: Date.now() - start, detail };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, latencyMs: Date.now() - start, detail };
  }
}
