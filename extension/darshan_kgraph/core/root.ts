// The root address of a page: scheme, host and port, with no path, query or fragment
// (for example https://en.wikipedia.org). Pages without an http or https address have none ("").
// A session is the same session only when its root address and its session id are both equal.

export function rootAddressOf(url: string | null | undefined): string {
  try {
    const u = new URL(String(url ?? ""));
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : "";
  } catch {
    return "";
  }
}

/** True for "" and for a value that is already a root address. */
export function isRootAddress(x: unknown): x is string {
  return typeof x === "string" && (x === "" || rootAddressOf(x) === x);
}

/** The root address of anything that may carry one; a missing one is "". */
export function rootOf(x: { rootAddress?: string } | null | undefined): string {
  return x?.rootAddress ?? "";
}

export interface SessionRef {
  sessionId: string;
  rootAddress?: string;
}

export function sameSession(a: SessionRef, b: SessionRef): boolean {
  return a.sessionId === b.sessionId && rootOf(a) === rootOf(b);
}

/** One string for the pair, for maps and DOM ids. "|" cannot occur in an origin or in a session id made here. */
export function sessionKey(ref: SessionRef): string {
  return `${rootOf(ref)}|${ref.sessionId}`;
}
