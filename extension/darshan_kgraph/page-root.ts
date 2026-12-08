// Which web page the user is on, for grouping the Sessions tab. The background records the root address of each
// tab as it becomes active (it can read http and https addresses through the existing host permissions; other
// pages give ""). Extension pages (options, privacy, terms) record their own tab ids, so they are skipped: the
// page that counts is the web page in the tab the side panel is attached to, or else in the active tab, and
// never the options page. Kept in chrome.storage.session; no new permission.
import { rootAddressOf } from "./core/root.ts";

export const TAB_HISTORY_KEY = "darshan_kgraph_tab_history";
export const EXTENSION_TABS_KEY = "darshan_kgraph_extension_tabs";
const MAX_HISTORY = 20;
const MAX_EXTENSION_TABS = 50;

export interface TabVisit {
  tabId: number;
  root: string;
  at: number;
}

type Area = Pick<chrome.storage.StorageArea, "get" | "set">;

/** Puts a tab first in the history (one entry per tab). */
export function withVisit(history: TabVisit[], visit: TabVisit): TabVisit[] {
  return [visit, ...history.filter((v) => v.tabId !== visit.tabId)].slice(0, MAX_HISTORY);
}

export function withoutTab(history: TabVisit[], tabId: number): TabVisit[] {
  return history.filter((v) => v.tabId !== tabId);
}

/** The root address of the most recent tab that is not one of the extension's own pages ("" when none). */
export function currentPageRoot(history: TabVisit[], extensionTabs: number[]): string {
  const skip = new Set(extensionTabs);
  return history.find((v) => !skip.has(v.tabId))?.root ?? "";
}

const asHistory = (x: unknown): TabVisit[] =>
  Array.isArray(x) ? x.filter((v): v is TabVisit => typeof v === "object" && v !== null && typeof v.tabId === "number" && typeof v.root === "string") : [];
const asTabs = (x: unknown): number[] => (Array.isArray(x) ? x.filter((v): v is number => typeof v === "number") : []);

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const job = queue.then(fn);
  queue = job.catch(() => undefined);
  return job;
}

export function recordVisit(area: Area, tabId: number, url: string | undefined, now = Date.now()): Promise<void> {
  return serial(async () => {
    const v = await area.get(TAB_HISTORY_KEY);
    await area.set({ [TAB_HISTORY_KEY]: withVisit(asHistory(v[TAB_HISTORY_KEY]), { tabId, root: rootAddressOf(url), at: now }) });
  });
}

export function forgetTab(area: Area, tabId: number): Promise<void> {
  return serial(async () => {
    const v = await area.get(TAB_HISTORY_KEY);
    await area.set({ [TAB_HISTORY_KEY]: withoutTab(asHistory(v[TAB_HISTORY_KEY]), tabId) });
  });
}

/** Called by the extension's own pages, so they never count as the page the user is on. */
export async function registerExtensionTab(area: Area, tabId: number | undefined): Promise<void> {
  if (typeof tabId !== "number") return;
  await serial(async () => {
    const v = await area.get(EXTENSION_TABS_KEY);
    const tabs = asTabs(v[EXTENSION_TABS_KEY]).filter((t) => t !== tabId);
    await area.set({ [EXTENSION_TABS_KEY]: [tabId, ...tabs].slice(0, MAX_EXTENSION_TABS) });
  });
}

export async function readPageRoot(area: Pick<chrome.storage.StorageArea, "get">): Promise<string> {
  const v = await area.get([TAB_HISTORY_KEY, EXTENSION_TABS_KEY]);
  return currentPageRoot(asHistory(v[TAB_HISTORY_KEY]), asTabs(v[EXTENSION_TABS_KEY]));
}

/** Background listeners. */
export function trackActiveTabs(): void {
  const area = chrome.storage.session;
  const note = (tab: chrome.tabs.Tab | undefined) => {
    if (tab?.id != null) void recordVisit(area, tab.id, tab.url ?? tab.pendingUrl).catch(() => {});
  };
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    chrome.tabs.get(tabId).then(note, () => {});
  });
  chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
    if (tab.active && (info.url || info.status === "complete")) note(tab);
  });
  chrome.windows.onFocusChanged.addListener((windowId) => {
    if (windowId === chrome.windows.WINDOW_ID_NONE) return;
    chrome.tabs.query({ active: true, windowId }).then(([tab]) => note(tab), () => {});
  });
  chrome.tabs.onRemoved.addListener((tabId) => void forgetTab(area, tabId).catch(() => {}));
  // A service worker that wakes up later still knows the active tab.
  chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => note(tab), () => {});
}

/** For extension pages: records the page's own tab id. */
export function registerThisPage(): void {
  try {
    chrome.tabs.getCurrent().then((tab) => registerExtensionTab(chrome.storage.session, tab?.id), () => {});
  } catch {
    /* not in a tab (for example the side panel) */
  }
}
