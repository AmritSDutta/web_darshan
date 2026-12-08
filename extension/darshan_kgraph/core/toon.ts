// TOON (Token-Oriented Object Notation): the format of everything darshan_kgraph hands to a language model.
// Objects are `key: value` lines indented by two spaces; arrays declare their length (`key[N]`); arrays of
// objects with the same primitive fields become a table (`key[N]{a,b}:` then one comma-separated row per line).
// Strings are quoted only when they would be ambiguous.

export type ToonPrimitive = string | number | boolean | null;
export type ToonValue = ToonPrimitive | ToonValue[] | { [key: string]: ToonValue | undefined };

const INDENT = "  ";

const isPrimitive = (v: unknown): v is ToonPrimitive => v === null || ["string", "number", "boolean"].includes(typeof v);
const isPlainObject = (v: unknown): v is Record<string, ToonValue | undefined> => typeof v === "object" && v !== null && !Array.isArray(v);

/** True when a string must be quoted to read back as the same string. */
export function needsQuotes(s: string): boolean {
  return (
    s === "" ||
    s !== s.trim() ||
    /[,:"\\[\]{}\n\r\t#]/.test(s) ||
    /^(true|false|null)$/.test(s) ||
    /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s) ||
    s.startsWith("-")
  );
}

function quote(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")}"`;
}

export function primitive(v: ToonPrimitive): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return String(v);
  if (typeof v === "number") return Number.isFinite(v) ? String(Object.is(v, -0) ? 0 : v) : "null";
  return needsQuotes(v) ? quote(v) : v;
}

function key(k: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(k) ? k : quote(k);
}

/** Field names of a table, or null when the array is not a uniform list of flat objects. */
function tableFields(items: ToonValue[]): string[] | null {
  if (items.length === 0 || !items.every(isPlainObject)) return null;
  const first = Object.keys(items[0] as object).filter((k) => (items[0] as Record<string, unknown>)[k] !== undefined);
  if (first.length === 0) return null;
  for (const item of items as Record<string, ToonValue | undefined>[]) {
    const keys = Object.keys(item).filter((k) => item[k] !== undefined);
    if (keys.length !== first.length || !first.every((k) => keys.includes(k) && isPrimitive(item[k]))) return null;
  }
  return first;
}

function encodeArray(name: string, items: ToonValue[], depth: number, out: string[]): void {
  const pad = INDENT.repeat(depth);
  if (items.length === 0) {
    out.push(`${pad}${name}[0]:`);
    return;
  }
  if (items.every(isPrimitive)) {
    out.push(`${pad}${name}[${items.length}]: ${items.map((v) => primitive(v as ToonPrimitive)).join(",")}`);
    return;
  }
  const fields = tableFields(items);
  if (fields) {
    out.push(`${pad}${name}[${items.length}]{${fields.map(key).join(",")}}:`);
    for (const item of items as Record<string, ToonPrimitive>[]) out.push(`${pad}${INDENT}${fields.map((f) => primitive(item[f]!)).join(",")}`);
    return;
  }
  out.push(`${pad}${name}[${items.length}]:`);
  for (const item of items) {
    if (isPrimitive(item)) {
      out.push(`${pad}${INDENT}- ${primitive(item)}`);
    } else if (Array.isArray(item)) {
      const inner: string[] = [];
      encodeArray("", item, 0, inner);
      out.push(`${pad}${INDENT}- ${inner[0]}`, ...inner.slice(1).map((l) => `${pad}${INDENT}${INDENT}${l}`));
    } else {
      const inner: string[] = [];
      encodeObject(item, 0, inner);
      if (inner.length === 0) out.push(`${pad}${INDENT}-`);
      else out.push(`${pad}${INDENT}- ${inner[0]}`, ...inner.slice(1).map((l) => `${pad}${INDENT}${INDENT}${l}`));
    }
  }
}

function encodeObject(obj: Record<string, ToonValue | undefined>, depth: number, out: string[]): void {
  const pad = INDENT.repeat(depth);
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (isPrimitive(v)) out.push(`${pad}${key(k)}: ${primitive(v)}`);
    else if (Array.isArray(v)) encodeArray(key(k), v, depth, out);
    else {
      out.push(`${pad}${key(k)}:`);
      encodeObject(v, depth + 1, out);
    }
  }
}

/** Encodes plain data (objects, arrays, strings, finite numbers, booleans, null) as TOON text. */
export function encodeToon(value: unknown): string {
  const data = toToonValue(value);
  const out: string[] = [];
  if (isPrimitive(data)) return primitive(data);
  if (Array.isArray(data)) encodeArray("", data, 0, out);
  else encodeObject(data, 0, out);
  return out.join("\n");
}

/** Plain data as ToonValue: undefined fields are dropped, anything else that is not plain data becomes a string. */
function toToonValue(v: unknown): ToonValue {
  if (isPrimitive(v)) return v;
  if (Array.isArray(v)) return v.map(toToonValue);
  if (isPlainObject(v)) {
    const out: Record<string, ToonValue> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = toToonValue(x);
    return out;
  }
  return String(v);
}

/** A table block on its own: `name[N]{columns}:` then one row per line. Cells that are not primitives become JSON strings. */
export function toonTable(name: string, columns: string[], rows: Record<string, unknown>[]): string {
  const cell = (v: unknown): string => (v === undefined ? "null" : isPrimitive(v) ? primitive(v) : primitive(JSON.stringify(v)));
  const lines = [`${name}[${rows.length}]{${columns.map(key).join(",")}}:`];
  for (const row of rows) lines.push(`${INDENT}${columns.map((c) => cell(row[c])).join(",")}`);
  return lines.join("\n");
}
