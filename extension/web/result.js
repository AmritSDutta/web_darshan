// Result normalization, size caps, and argument validation for web tools.

export const TRUNCATION_MARKER = " …[truncated]";
export const DEFAULT_MAX_RESULTS = 5;
export const MAX_RESULTS_LIMIT = 10;
export const MAX_FIELD_CHARS = 2000;
export const MAX_RESULT_CHARS = 12000;

export function truncateText(value, max = MAX_FIELD_CHARS) {
  const text = typeof value === "string" ? value : value == null ? "" : String(value);
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - TRUNCATION_MARKER.length)) + TRUNCATION_MARKER;
}

export function resolveMaxResults(settings) {
  const n = Number(settings?.maxWebResults);
  if (!Number.isFinite(n)) return DEFAULT_MAX_RESULTS;
  return Math.min(MAX_RESULTS_LIMIT, Math.max(1, Math.floor(n)));
}

export function normalizeResults(results, { maxResults = DEFAULT_MAX_RESULTS, maxChars = MAX_RESULT_CHARS } = {}) {
  const limit = Math.min(MAX_RESULTS_LIMIT, Math.max(1, Math.floor(Number(maxResults)) || DEFAULT_MAX_RESULTS));
  const out = [];
  for (const item of Array.isArray(results) ? results : []) {
    if (out.length >= limit) break;
    if (!item || typeof item.url !== "string" || !item.url) continue;
    const entry = { title: truncateText(item.title, 300), url: item.url };
    if ("snippet" in item) entry.snippet = truncateText(item.snippet);
    if ("score" in item && Number.isFinite(item.score)) entry.score = item.score;
    if (typeof item.content === "string") entry.content = truncateText(item.content);
    out.push(entry);
  }
  return limitResult(out, { maxChars });
}

function longestString(node, path = []) {
  let best = null;
  const visit = (value, here) => {
    if (typeof value === "string") {
      if (!best || value.length > best.length) best = { path: here, length: value.length };
    } else if (Array.isArray(value)) {
      value.forEach((v, i) => visit(v, [...here, i]));
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) visit(v, [...here, k]);
    }
  };
  visit(node, path);
  return best;
}

function setAt(root, path, value) {
  let node = root;
  for (let i = 0; i < path.length - 1; i++) node = node[path[i]];
  node[path[path.length - 1]] = value;
}

function getAt(root, path) {
  return path.reduce((node, key) => node[key], root);
}

export function limitResult(result, { maxChars = MAX_RESULT_CHARS } = {}) {
  const out = JSON.parse(JSON.stringify(result ?? null));
  const size = () => JSON.stringify(out).length;
  const list = () => (Array.isArray(out) ? out : Array.isArray(out?.results) ? out.results : null);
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
    setAt(out, longest.path, truncateText(current, Math.max(TRUNCATION_MARKER.length, current.length - overflow)));
  }
  return out;
}

export function requireString(value, name, { max = 2000 } = {}) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${name} is required and must be a non-empty string.`);
  if (value.length > max) throw new Error(`${name} must be at most ${max} characters.`);
  return value.trim();
}

export function optionalInteger(value, name, { min, max, fallback }) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return value;
}

export function optionalEnum(value, name, allowed, fallback) {
  if (value === undefined || value === null) return fallback;
  if (!allowed.includes(value)) throw new Error(`${name} must be one of: ${allowed.join(", ")}.`);
  return value;
}

export function optionalBoolean(value, name, fallback = false) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new Error(`${name} must be a boolean.`);
  return value;
}

export function requireObject(value, name = "arguments") {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name} must be an object.`);
  return value;
}

export const READ_ONLY_ANNOTATIONS = Object.freeze({ readOnlyHint: true, consequentialHint: false });

export async function timed(fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    return { ok: true, latencyMs: Date.now() - start, detail };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - start, detail: String(err?.message || err) };
  }
}
