// The query tool is read-only. The scan below ignores string literals, quoted names and comments, so a word
// like "delete" inside a value does not count, and a write clause hidden behind a comment still does.

// INSERT is the GQL form of CREATE; Relate runs it, so it is a write clause too.
const WRITE_CLAUSES = ["CREATE", "INSERT", "MERGE", "SET", "DELETE", "DETACH", "REMOVE", "DROP", "CALL", "LOAD", "FOREACH", "ALTER", "GRANT", "DENY", "REVOKE"] as const;

/** The query with string literals, `quoted names` and comments replaced by spaces. */
export function stripLiteralsAndComments(query: string): string {
  let out = "";
  let i = 0;
  while (i < query.length) {
    const c = query[i]!;
    const next = query[i + 1];
    if (c === "/" && next === "/") {
      while (i < query.length && query[i] !== "\n") (out += " "), i++;
    } else if (c === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < query.length && !(query[i] === "*" && query[i + 1] === "/")) (out += query[i] === "\n" ? "\n" : " "), i++;
      if (i < query.length) (out += "  "), (i += 2);
    } else if (c === "'" || c === '"' || c === "`") {
      out += " ";
      i++;
      while (i < query.length && query[i] !== c) {
        if (query[i] === "\\" && c !== "`") (out += " "), i++;
        out += " ";
        i++;
      }
      if (i < query.length) (out += " "), i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The first write clause in the query, or null. */
export function findWriteClause(query: string): string | null {
  const bare = stripLiteralsAndComments(query).toUpperCase();
  for (const word of WRITE_CLAUSES) {
    if (new RegExp(`(^|[^A-Z0-9_$.])${word}(?![A-Z0-9_$])`).test(bare)) return word;
  }
  return null;
}

/** True when the engine reports that a statement changed the graph. */
export function statsShowWrite(stats: unknown): boolean {
  if (typeof stats !== "object" || stats === null) return false;
  return Object.values(stats as Record<string, unknown>).some((v) => typeof v === "number" && v > 0);
}
