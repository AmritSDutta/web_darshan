export async function getAllFrameOrigins(tabId) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId });
  const origins =
    frames
      ?.map((frame) => {
        try {
          return new URL(frame.url).origin;
        } catch {
          return "null";
        }
      })
      ?.filter((origin) => origin !== "null") ?? [];
  return [...new Set(origins)];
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
