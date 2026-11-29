const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// https anywhere, or http on loopback. This is the WebMCP spec's
// "potentially trustworthy" rule for the origins this extension deals with.
export function isTrustworthyUrl(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" || (protocol === "http:" && LOOPBACK_HOSTS.has(hostname));
  } catch {
    return false;
  }
}

// Origin of every frame in a tab, taken from webNavigation rather than from the page.
// Non-trustworthy frames are skipped because the WebMCP spec rejects getTools()
// outright when fromOrigins contains one.
export async function getFrameOrigins(tabId) {
  let frames = [];
  try {
    frames = (await chrome.webNavigation.getAllFrames({ tabId })) || [];
  } catch {
    /* tab closed or not accessible */
  }
  const byFrameId = {};
  for (const frame of frames) {
    if (!isTrustworthyUrl(frame.url)) continue;
    byFrameId[frame.frameId] = new URL(frame.url).origin;
  }
  return { byFrameId, origins: [...new Set(Object.values(byFrameId))] };
}

export function encodeToolName(frameId, name) {
  return `_${Number(frameId) || 0}_${name}`;
}

export function decodeToolName(encoded) {
  const rest = String(encoded || "").replace(/^_/, "");
  const split = rest.split(/_(.*)/s);
  return {
    frameId: parseInt(split[0], 10) || 0,
    name: split[1] || encoded,
  };
}
