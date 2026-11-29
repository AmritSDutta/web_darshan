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

export function assertSecureBaseUrl(url) {
  if (url && !isTrustworthyUrl(url)) {
    throw new Error("Base URLs must use https, or http on localhost.");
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

export const UNKNOWN_ORIGIN = "(unknown origin)";

export function evaluateExecutionSafety({
  tool,
  byFrameId = {},
  includeCrossOriginTools = false,
  confirmToolCalls = true,
  allowedOrigins = new Set(),
}) {
  const topOrigin = byFrameId[0];
  const targetFrameId = tool.frameId || 0;
  // No fallback to the listing-time label: a frame without a trustworthy origin is unknown.
  const targetOrigin = byFrameId[targetFrameId] || UNKNOWN_ORIGIN;

  // A known frame with another origin is cross-origin, whatever the top page's scheme.
  if (
    targetFrameId &&
    targetOrigin !== UNKNOWN_ORIGIN &&
    targetOrigin !== topOrigin &&
    !includeCrossOriginTools
  ) {
    throw new Error(`"${tool.name}" runs in ${targetOrigin}. Turn on cross-origin tools to allow it.`);
  }

  const readOnly =
    tool.annotations?.readOnlyHint === true && tool.annotations?.consequentialHint !== true;

  const needsApproval = Boolean(confirmToolCalls && !readOnly && !allowedOrigins.has(targetOrigin));
  const expectReadOnly = Boolean(confirmToolCalls && readOnly);

  return {
    targetFrameId,
    targetOrigin,
    topOrigin,
    readOnly,
    needsApproval,
    expectReadOnly,
  };
}

export function verifyPostApprovalOrigin(targetOrigin, postApprovalFrames = {}, targetFrameId = 0) {
  const postApprovalOrigin = postApprovalFrames[targetFrameId] || UNKNOWN_ORIGIN;
  if (postApprovalOrigin !== targetOrigin) {
    throw new Error(
      `Target frame origin changed from ${targetOrigin} to ${postApprovalOrigin}. Tool execution aborted for safety.`
    );
  }
  return postApprovalOrigin;
}
