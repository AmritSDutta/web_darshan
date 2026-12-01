import { getFrameOrigins } from "./utils.js";
import { loadSettings } from "./storage.js";
import { createPauseStore } from "./pause.js";

const pauses = createPauseStore({ area: chrome.storage.session, app: "darshan", changes: chrome.storage.onChanged });
pauses.load().catch(() => {});

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({});
  for (const { id: tabId } of tabs) {
    chrome.scripting
      .executeScript({
        target: { tabId, allFrames: true },
        files: ["dist/content.js"],
      })
      .catch(() => {});
    chrome.scripting
      .executeScript({
        target: { tabId, allFrames: true },
        files: ["dist/injected.js"],
        world: "MAIN",
      })
      .catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => pauses.forget(tabId).catch(() => {}));

chrome.tabs.onActivated.addListener(({ tabId }) => updateBadge(tabId));
chrome.tabs.onUpdated.addListener((tabId) => updateBadge(tabId));
chrome.webNavigation.onCompleted.addListener(({ tabId }) => updateBadge(tabId));

async function updateBadge(tabId) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== tabId) return;
  chrome.action.setBadgeText({ text: "", tabId });
  chrome.action.setBadgeBackgroundColor({ color: "#2563eb" });
  const { origins } = await getFrameOrigins(tab.id);
  const { includeCrossOriginTools } = await loadSettings();
  const fromOrigins = includeCrossOriginTools ? origins : undefined;
  chrome.tabs
    .sendMessage(tabId, { action: "LIST_TOOLS", fromOrigins }, { frameId: 0 })
    .catch(({ message }) => {
      chrome.runtime.sendMessage({ message, tabId }).catch(() => {});
    });
}

chrome.runtime.onMessage.addListener(({ action, tools }, { tab, frameId }, sendResponse) => {
  if (action === "INJECT_GET_FRAME_ID") {
    chrome.scripting
      .executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: installFrameIdListener,
      })
      .catch(() => {})
      .finally(sendResponse);
    return true;
  }
  if (action === "GET_FRAME_ID") {
    sendResponse(frameId);
    return;
  }
  if (tools !== undefined && tab?.id != null) {
    const text = tools.length ? `${tools.length}` : "";
    chrome.action.setBadgeText({ text, tabId: tab.id });
  }
});

function installFrameIdListener() {
  if (window.webmcpFrameIdListenerInstalled) return;
  window.webmcpFrameIdListenerInstalled = true;
  window.addEventListener("message", async ({ data, source, origin }) => {
    if (data?.action !== "GET_FRAME_ID") return;
    for (let i = 0; i < 10; i++) {
      const id = await chrome.runtime.sendMessage({ action: "GET_FRAME_ID" });
      if (id != null) {
        source.postMessage({ action: "GET_FRAME_ID_RESPONSE", frameId: id }, origin);
        return;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  });
}
