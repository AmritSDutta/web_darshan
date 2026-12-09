import { getFrameOrigins } from "./utils.ts";
import { loadSettings } from "./storage.ts";
import { createPauseStore } from "./pause.ts";
import { trackActiveTabs } from "./darshan_kgraph/page-root.ts";
import { closeOptionsPages, type OptionsToggleEnv } from "./settings-summary.ts";

const pauses = createPauseStore({ area: chrome.storage.session, app: "darshan", changes: chrome.storage.onChanged });
pauses.load().catch(() => {});

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// Remembers which web page each recently active tab shows, for the Sessions tab of the options page.
trackActiveTabs();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "darshan-sidepanel") return;
  port.onDisconnect.addListener(async () => {
    try {
      const panels = await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL" as chrome.runtime.ContextType] });
      if (panels.length === 0) {
        await closeOptionsPages({ runtime: chrome.runtime, tabs: chrome.tabs } as unknown as OptionsToggleEnv);
      }
    } catch {
      /* ignore if browser is shutting down */
    }
  });
});

chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({});
  for (const { id: tabId } of tabs) {
    chrome.scripting
      .executeScript({
        target: { tabId: tabId!, allFrames: true },
        files: ["dist/content.js"],
      })
      .catch(() => {});
    chrome.scripting
      .executeScript({
        target: { tabId: tabId!, allFrames: true },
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

async function updateBadge(tabId: number) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== tabId) return;
  chrome.action.setBadgeText({ text: "", tabId });
  chrome.action.setBadgeBackgroundColor({ color: "#2563eb" });
  const { origins } = await getFrameOrigins(tab.id);
  const { includeCrossOriginTools } = await loadSettings({ decrypt: "none" });
  const fromOrigins = includeCrossOriginTools ? origins : undefined;
  chrome.tabs
    .sendMessage(tabId, { action: "LIST_TOOLS", fromOrigins }, { frameId: 0 })
    .catch(({ message }) => {
      chrome.runtime.sendMessage({ message, tabId }).catch(() => {});
    });
}

type BackgroundMessage = { action?: string; tools?: unknown[] };

chrome.runtime.onMessage.addListener((message, { tab, frameId }, sendResponse) => {
  const data = (message ?? {}) as BackgroundMessage;
  const action = data.action;
  const tools = Array.isArray(data.tools) ? data.tools : undefined;
  if (action === "INJECT_GET_FRAME_ID") {
    chrome.scripting
      .executeScript({
        target: { tabId: tab!.id!, allFrames: true },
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
    chrome.action.setBadgeText({ text, tabId: tab!.id! });
  }
});

function installFrameIdListener() {
  const listenerWindow = window as Window & { webmcpFrameIdListenerInstalled?: boolean };
  if (listenerWindow.webmcpFrameIdListenerInstalled) return;
  listenerWindow.webmcpFrameIdListenerInstalled = true;
  window.addEventListener("message", async ({ data, source, origin }) => {
    if (data?.action !== "GET_FRAME_ID" || source == null) return;
    for (let i = 0; i < 10; i++) {
      const id = await chrome.runtime.sendMessage({ action: "GET_FRAME_ID" });
      if (id != null) {
        (source as Window).postMessage({ action: "GET_FRAME_ID_RESPONSE", frameId: id }, origin);
        return;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  });
}
