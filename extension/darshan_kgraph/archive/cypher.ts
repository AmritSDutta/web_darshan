// Literal Cypher values for the export file: strings (escaped), finite numbers, booleans, null, lists and maps.
// Every value of a statement is written inline, so the file needs no parameters.

export function cypherString(s: string): string {
  return `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")}'`;
}

export function cypherKey(k: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : `\`${k.replace(/`/g, "``")}\``;
}

export function cypherLiteral(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return cypherString(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("Only finite numbers can be exported.");
    return String(v);
  }
  if (Array.isArray(v)) return `[${v.map(cypherLiteral).join(", ")}]`;
  if (typeof v === "object") return cypherMap(v as Record<string, unknown>);
  throw new Error(`A ${typeof v} cannot be exported.`);
}

/** A property map, leaving out undefined and null values (Relate does not store null properties). */
export function cypherMap(o: Record<string, unknown>): string {
  const parts = Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${cypherKey(k)}: ${cypherLiteral(v)}`);
  return `{${parts.join(", ")}}`;
}
