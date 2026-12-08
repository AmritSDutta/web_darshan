// Warns when a page's HTML is newer than the scripts built for it. extension/dist/ is not in git, so after a
// pull the HTML (loaded as is) can be newer than the bundle until `npm run build` runs again.

declare const __DARSHAN_HTML_HASHES__: string | undefined;

export const STALE_BUILD_MESSAGE =
  "This page was updated, but the extension's scripts were not rebuilt. Run npm run build, then reload the extension in chrome://extensions.";

export function builtHashes(): Record<string, string> {
  try {
    return typeof __DARSHAN_HTML_HASHES__ === "string" ? (JSON.parse(__DARSHAN_HTML_HASHES__) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** True when the page's current HTML differs from the HTML the bundle was built with. */
export async function isStale(page: string, readPage: (page: string) => Promise<string>, built = builtHashes()): Promise<boolean> {
  const expected = built[page];
  if (!expected) return false;
  try {
    return (await sha256Hex(await readPage(page))) !== expected;
  } catch {
    return false;
  }
}

/** Shows a banner at the top of the page when the build is stale. */
export async function warnIfStale(doc: Document, page: string): Promise<void> {
  const stale = await isStale(page, async (p) => (await fetch(chrome.runtime.getURL(p), { cache: "no-store" })).text());
  if (!stale) return;
  const banner = doc.createElement("div");
  banner.className = "stale-build-banner";
  banner.setAttribute("role", "alert");
  banner.textContent = STALE_BUILD_MESSAGE;
  doc.body.prepend(banner);
}
