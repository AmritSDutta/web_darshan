import {
  getFrameOrigins,
  isTrustworthyUrl,
  assertSecureBaseUrl,
  UNKNOWN_ORIGIN,
  evaluateExecutionSafety,
  verifyPostApprovalOrigin,
} from "./utils.ts";
import { generateTemplateFromSchema } from "./schema.ts";
import { loadSettings, saveSettings, PROVIDERS, GEMINI_TEXT_MODELS, THEMES, providerReady } from "./storage.ts";
import { sendPrompt, suggestPrompt } from "./providers.ts";
import { testProviderConnection } from "./connection-tester.ts";
import { renderMarkdown } from "./markdown.ts";
import { extractPage, pageReadResult, createPageBudget } from "./page-read.ts";
import { llmFreeHighlight } from "./llm-free-highlights.ts";
import { pageViewInPage, pageViewResult, toPageViewCommand, type PageViewResult } from "./page-highlight.ts";
import { buildAgentTools, executeRouted } from "./tools.ts";
import { resetWebToolBudget } from "./web/registry.ts";
import { createEgressGuard, hostsInText } from "./web/egress-guard.ts";
import { resetDecisionToolBudget } from "./decision/index.ts";
import { resetDictionaryToolBudget } from "./dictionary/index.ts";
import { resetMathToolBudget } from "./math/index.ts";
import { createPageBanner } from "./page-banner.ts";
import { createPauseStore, mountPauseButton, renderPausedNotice } from "./pause.ts";
import type { ChatHistoryEntry, ExtensionSettings, ProviderId, ToolAnnotations, TokenUsage, WebMcpTool } from "./types.ts";

const $id = (id: string): any => document.getElementById(id);
const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const statusDiv = $id("status");
const tbody = $id("tableBody");
const thead = $id("tableHeaderRow");
const copyToClipboard = $id("copyToClipboard");
const copyAsJSON = $id("copyAsJSON");
const toolNames = $id("toolNames");
const inputArgsText = $id("inputArgsText");
const executeBtn = $id("executeBtn");
const toolResults = $id("toolResults");
const userPromptText = $id("userPromptText");
const promptBtn = $id("promptBtn");
const traceBtn = $id("traceBtn");
const resetBtn = $id("resetBtn");
const promptResults = $id("promptResults");
const providerSelect = $id("providerSelect");
const providerStatus = $id("providerStatus");
const geminiModelSelect = $id("geminiModelSelect");
const modelTextInput = $id("modelTextInput");
const toolCountBadge = $id("toolCountBadge");
const toolsAccordion = $id("toolsAccordion");
const chatMessages = $id("chatMessages");
const chatEmptyState = $id("chatEmptyState");
const openOptionsBtn = $id("openOptionsBtn");
const crossOriginToggle = $id("crossOriginToggle");
const approvalBar = $id("approvalBar");
const approvalText = $id("approvalText");
const approvalArgs = $id("approvalArgs");
const approveOnceBtn = $id("approveOnceBtn");
const approveAlwaysBtn = $id("approveAlwaysBtn");
const denyBtn = $id("denyBtn");

const settingsAccordion = $id("settingsAccordion");
const settingsStatusBadge = $id("settingsStatusBadge");
const activeProviderModelPill = $id("activeProviderModelPill");
const settingsApiKeyGroup = $id("settingsApiKeyGroup");
const settingsApiKeyInput = $id("settingsApiKeyInput");
const toggleApiKeyVisibilityBtn = $id("toggleApiKeyVisibilityBtn");
const settingsBaseUrlGroup = $id("settingsBaseUrlGroup");
const settingsBaseUrlInput = $id("settingsBaseUrlInput");
const testConnectionBtn = $id("testConnectionBtn");
const testConnectionStatus = $id("testConnectionStatus");
const settingsConfirmToolCalls = $id("settingsConfirmToolCalls");
const settingsSuggestPrompt = $id("settingsSuggestPrompt");
const settingsHighlightMode = $id("settingsHighlightMode");
const localHighlightBtn = $id("localHighlightBtn");
const themeSelect = $id("themeSelect");
const saveSettingsBtn = $id("saveSettingsBtn");
const settingsSaveStatus = $id("settingsSaveStatus");
const openFullOptionsLink = $id("openFullOptionsLink");
const pauseBtn = $id("pauseBtn");
const pausedNotice = $id("pausedNotice");

const APP_NAME = "WebMCP Darshan";
const PAUSED_TOOL_ERROR = "This tab is paused. Resume it to read the page or use page tools.";
const APPROVAL_TIMEOUT_MS = 60000;
const SUGGEST_INTERVAL_MS = 15000;

function applyTheme(theme?: string) {
  const t = theme || "aurora";
  document.documentElement.setAttribute("data-theme", t);
  document.body.setAttribute("data-theme", t);
}

function themeBannerColors(): { bg: string; text: string; edge: string } {
  const style = getComputedStyle(document.body);
  return {
    bg: style.getPropertyValue("--surface").trim() || "#1f2d3d",
    text: style.getPropertyValue("--text").trim() || "#e6edf3",
    edge: style.getPropertyValue("--accent").trim() || "#f2c14e",
  };
}

const pauses = createPauseStore({ area: chrome.storage.session, app: "darshan", changes: chrome.storage.onChanged });
let activeTabId: number | null = null;
let activeTabUrl = "";
const isPaused = (): boolean => pauses.isPaused(activeTabId);

const pageBanner = createPageBanner({
  ext: chrome,
  app: "darshan",
  getColors: themeBannerColors,
  textFor: (url) => {
    let host = "";
    try { host = url ? new URL(url).host : ""; } catch {}
    return host ? `${APP_NAME} is active on ${host}` : `${APP_NAME} is active on this tab`;
  },
});

const pauseButton = pauseBtn
  ? mountPauseButton({
      button: pauseBtn,
      appName: APP_NAME,
      onToggle: async (next) => {
        if (activeTabId == null) return;
        await pauses.setPaused(activeTabId, next);
        await syncVisibility();
      },
    })
  : null;

function clearChatHistory() {
  history = [];
  historyTabId = null;
  trace = [];
  if (promptResults) promptResults.textContent = "";
  chatMessages?.replaceChildren();
  if (chatEmptyState) {
    chatEmptyState.classList.remove("is-hidden");
    chatMessages?.appendChild(chatEmptyState);
  }
}

async function syncVisibility(tab?: chrome.tabs.Tab) {
  if (!tab) {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    tab = active;
  }
  activeTabId = tab?.id ?? null;
  activeTabUrl = tab?.url || "";
  const paused = isPaused();
  pauseButton?.setEnabled(activeTabId != null);
  pauseButton?.set(paused);
  renderPausedNotice({ node: pausedNotice, appName: APP_NAME, paused, onClearChat: clearChatHistory });
  if (activeTabId != null && !paused && (!activeTabUrl || /^https?:\/\//i.test(activeTabUrl))) {
    await pageBanner.show(activeTabId, activeTabUrl);
  } else {
    await pageBanner.hide();
  }
}

await pauses.load().catch(() => {});
pauses.onChanged(() => { syncVisibility().catch(() => {}); });

let currentTools: WebMcpTool[] = [];
let originByFrameId: Record<number, string> = {};
// The tab whose tools are in currentTools. Calls only ever go to this tab.
let toolsTabId: number | null = null;
// Origins the user chose to trust with "Always allow", for the current tab only.
let allowedOrigins = new Set<string>();
let settings: ExtensionSettings = await loadSettings();
applyTheme(settings.theme);
let history: ChatHistoryEntry[] = [];
let historyTabId: number | null = null;
let trace: unknown[] = [];
let lastSuggested = "";
let suggestId = 0;
let lastSuggestAt = 0;
let settleApproval: ((choice: string) => void) | null = null;

for (const provider of PROVIDERS) {
  const option = document.createElement("option");
  option.value = provider.id;
  option.textContent = provider.label;
  providerSelect.appendChild(option);
}
providerSelect.value = settings.provider;

for (const model of GEMINI_TEXT_MODELS) {
  const option = document.createElement("option");
  option.value = model;
  option.textContent = model;
  geminiModelSelect.appendChild(option);
}

if (themeSelect) {
  for (const t of THEMES) {
    const option = document.createElement("option");
    option.value = t.id;
    option.textContent = t.label;
    themeSelect.appendChild(option);
  }
  themeSelect.value = settings.theme || "aurora";
  themeSelect.onchange = async () => {
    const chosen = themeSelect.value;
    settings.theme = chosen;
    applyTheme(chosen);
    await saveSettings({ theme: chosen });
    pageBanner.refresh();
  };
}

crossOriginToggle.checked = settings.includeCrossOriginTools === true;

function getActiveModelName(): string {
  const p = settings.provider;
  if (p === "gemini") return settings.geminiModel || "gemini-3.8-flash";
  if (p === "openai") return settings.openaiModel || "gpt-6-luna";
  if (p === "custom") return settings.customModel || "gpt-6-luna";
  return p;
}

function updateActiveModelPill() {
  if (!activeProviderModelPill) return;
  const p = settings.provider;
  const providerObj = PROVIDERS.find((item) => item.id === p);
  const providerName = providerObj ? providerObj.label.replace(/\s*\(.*\)/, "") : p;
  const currentModel = getActiveModelName();
  activeProviderModelPill.textContent = `${providerName} • ${currentModel}`;
}

function refreshModelUi() {
  if (settings.provider === "gemini") {
    geminiModelSelect.classList.remove("is-hidden");
    modelTextInput.classList.add("is-hidden");
    geminiModelSelect.value = settings.geminiModel;
  } else {
    geminiModelSelect.classList.add("is-hidden");
    modelTextInput.classList.remove("is-hidden");
    const providerModelMap: Record<string, string> = {
      openai: settings.openaiModel,
      custom: settings.customModel,
    };
    modelTextInput.value = providerModelMap[settings.provider] || "";
    modelTextInput.placeholder = `${settings.provider} model...`;
  }
  updateActiveModelPill();
}

function refreshSettingsUi() {
  const p = settings.provider;
  const hasKey = true;
  if (settingsApiKeyGroup) settingsApiKeyGroup.classList.toggle("is-hidden", !hasKey);
  if (hasKey && settingsApiKeyInput) {
    const keyMap: Record<ProviderId, "geminiApiKey" | "openaiApiKey" | "customApiKey"> = {
      gemini: "geminiApiKey",
      openai: "openaiApiKey",
      custom: "customApiKey",
    };
    settingsApiKeyInput.value = settings[keyMap[p]] || "";
  }

  const hasBaseUrl = p === "openai" || p === "custom";
  if (settingsBaseUrlGroup) settingsBaseUrlGroup.classList.toggle("is-hidden", !hasBaseUrl);
  if (hasBaseUrl && settingsBaseUrlInput) {
    const urlMap: Record<"openai" | "custom", "openaiBaseUrl" | "customBaseUrl"> = {
      openai: "openaiBaseUrl",
      custom: "customBaseUrl",
    };
    settingsBaseUrlInput.value = settings[urlMap[p as "openai" | "custom"]] || "";
    const placeholderMap = {
      openai: "https://api.openai.com/v1",
      custom: "https://api.your-endpoint.com/v1",
    };
    settingsBaseUrlInput.placeholder = placeholderMap[p] || "";
  }

  if (settingsConfirmToolCalls) settingsConfirmToolCalls.checked = settings.confirmToolCalls !== false;
  if (settingsSuggestPrompt) settingsSuggestPrompt.checked = settings.suggestUserPrompt !== false;
  if (settingsHighlightMode) settingsHighlightMode.value = settings.highlightMode === "local" ? "local" : "llm";
  localHighlightBtn?.classList.toggle("is-hidden", settings.highlightMode !== "local");
  if (themeSelect && settings.theme) themeSelect.value = settings.theme;

  const ready = providerReady(settings);
  if (settingsStatusBadge) {
    const label = ready ? "Configured" : "Not configured";
    settingsStatusBadge.textContent = ready ? "\u2713" : "\u2715";
    settingsStatusBadge.title = label;
    settingsStatusBadge.setAttribute("aria-label", label);
    settingsStatusBadge.classList.toggle("ok", ready);
  }
}

function refreshProviderUi() {
  const ready = providerReady(settings);
  promptBtn.disabled = !ready;
  resetBtn.disabled = !ready;
  providerStatus.textContent = ready ? settings.provider : "not configured";
  providerStatus.classList.toggle("ok", ready);
  refreshModelUi();
  refreshSettingsUi();
}

refreshProviderUi();

providerSelect.onchange = async () => {
  settings.provider = providerSelect.value;
  await saveSettings({ provider: settings.provider });
  history = [];
  historyTabId = null;
  if (testConnectionStatus) testConnectionStatus.classList.add("is-hidden");
  refreshProviderUi();
};

geminiModelSelect.onchange = async () => {
  settings.geminiModel = geminiModelSelect.value;
  await saveSettings({ geminiModel: settings.geminiModel });
  updateActiveModelPill();
};

modelTextInput.onchange = async () => {
  const val = modelTextInput.value.trim();
  if (!val) return;
  const fieldMap: Record<"openai" | "custom", "openaiModel" | "customModel"> = {
    openai: "openaiModel",
    custom: "customModel",
  };
  if (settings.provider === "gemini") return;
  const field = fieldMap[settings.provider];
  settings[field] = val;
  await saveSettings({ [field]: val });
  updateActiveModelPill();
};

crossOriginToggle.onchange = async () => {
  settings.includeCrossOriginTools = crossOriginToggle.checked;
  await saveSettings({ includeCrossOriginTools: settings.includeCrossOriginTools });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) await listTools(tab.id!);
};

if (openOptionsBtn) {
  openOptionsBtn.onclick = () => {
    if (settingsAccordion) {
      settingsAccordion.open = !settingsAccordion.open;
      if (settingsAccordion.open) {
        settingsAccordion.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  };
}

if (openFullOptionsLink) {
  openFullOptionsLink.onclick = (event: MouseEvent) => {
    event.preventDefault();
    chrome.runtime.openOptionsPage();
  };
}

if (toggleApiKeyVisibilityBtn) {
  toggleApiKeyVisibilityBtn.onclick = () => {
    const isPw = settingsApiKeyInput.type === "password";
    settingsApiKeyInput.type = isPw ? "text" : "password";
  };
}

if (testConnectionBtn) {
  testConnectionBtn.onclick = async () => {
    testConnectionBtn.disabled = true;
    testConnectionStatus.classList.remove("is-hidden", "passed", "failed");
    testConnectionStatus.classList.add("testing");
    testConnectionStatus.replaceChildren();

    const spinner = document.createElement("span");
    spinner.className = "test-spinner";
    const label = document.createElement("span");
    label.textContent = `Testing ${settings.provider}...`;
    testConnectionStatus.appendChild(spinner);
    testConnectionStatus.appendChild(label);

    const p = settings.provider;
    const modelMap = {
      gemini: settings.geminiModel || "gemini-3.8-flash",
      openai: settings.openaiModel || "gpt-6-luna",
      custom: settings.customModel || "gpt-6-luna",
    };
    const enteredKey = settingsApiKeyInput ? settingsApiKeyInput.value.trim() : "";
    const enteredBaseUrl = settingsBaseUrlInput ? settingsBaseUrlInput.value.trim() : "";
    const enteredModel = p === "gemini" ? geminiModelSelect.value : (modelTextInput.value.trim() || modelMap[p]);

    try {
      const res = await testProviderConnection({
        provider: p,
        apiKey: enteredKey,
        baseUrl: enteredBaseUrl,
        model: enteredModel,
      });
      testConnectionStatus.className = "test-status-box passed";
      testConnectionStatus.textContent = `✓ Connected in ${res.latencyMs}ms: "${res.reply}"`;
    } catch (err) {
      testConnectionStatus.className = "test-status-box failed";
      testConnectionStatus.textContent = `✕ Connection failed: ${errorMessage(err)}`;
    } finally {
      testConnectionBtn.disabled = false;
    }
  };
}

if (saveSettingsBtn) {
  saveSettingsBtn.onclick = async () => {
    const p = settings.provider;
    if (p === "openai" || p === "custom") {
      const bUrl = settingsBaseUrlInput ? settingsBaseUrlInput.value.trim() : "";
      if (bUrl && !isTrustworthyUrl(bUrl)) {
        if (settingsSaveStatus) {
          settingsSaveStatus.textContent = "Base URLs must use https, or http on localhost.";
          setTimeout(() => {
            settingsSaveStatus.textContent = "";
          }, 3000);
        }
        return;
      }
    }
    const patch: Partial<ExtensionSettings> = {
      confirmToolCalls: settingsConfirmToolCalls.checked,
      suggestUserPrompt: settingsSuggestPrompt.checked,
      highlightMode: settingsHighlightMode.value === "local" ? "local" : "llm",
      theme: themeSelect ? themeSelect.value : (settings.theme || "aurora"),
    };

    if (p === "gemini") {
      patch.geminiApiKey = settingsApiKeyInput.value.trim();
    } else if (p === "openai") {
      patch.openaiApiKey = settingsApiKeyInput.value.trim();
      patch.openaiBaseUrl = settingsBaseUrlInput.value.trim() || "https://api.openai.com/v1";
    } else if (p === "custom") {
      patch.customApiKey = settingsApiKeyInput.value.trim();
      patch.customBaseUrl = settingsBaseUrlInput.value.trim();
    }

    await saveSettings(patch);
    Object.assign(settings, patch);
    refreshProviderUi();
    if (settingsAccordion) settingsAccordion.open = false;
    if (settingsSaveStatus) {
      settingsSaveStatus.textContent = "Saved!";
      setTimeout(() => {
        settingsSaveStatus.textContent = "";
      }, 2000);
    }
  };
}

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return;
  settings = await loadSettings();
  applyTheme(settings.theme);
  providerSelect.value = settings.provider;
  crossOriginToggle.checked = settings.includeCrossOriginTools === true;
  if (themeSelect && settings.theme) themeSelect.value = settings.theme;
  refreshProviderUi();
});

async function listTools(tabId: number) {
  try {
    const { byFrameId, origins } = await getFrameOrigins(tabId);
    originByFrameId = byFrameId;
    // Other origins are only asked for when the user opted in.
    const fromOrigins = settings.includeCrossOriginTools ? origins : undefined;
    await chrome.tabs.sendMessage(tabId, { action: "LIST_TOOLS", fromOrigins }, { frameId: 0 });
  } catch (error) {
    statusDiv.textContent = errorMessage(error);
    statusDiv.hidden = false;
    copyToClipboard.hidden = true;
  }
}

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) await listTools(tab.id!);
})();

chrome.runtime.onMessage.addListener(async (message, sender) => {
  const { type, tools, url, tabId } = message;
  if (type && type !== "toolsChanged") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  // Every message type is checked the same way: top frame of the active tab.
  if (sender.tab && sender.tab.id !== tab.id) return;
  if (sender.frameId) return;
  if (tabId && tabId !== tab.id) return;
  if (type === "toolsChanged") {
    await listTools(tab.id!);
    return;
  }
  if (!message.message && !tools) return;
  toolsTabId = tab.id!;
  try {
    const { byFrameId } = await getFrameOrigins(tab.id!);
    originByFrameId = byFrameId;
  } catch {}
  renderTools(tools, message.message, url || tab.url);
});

// "Always allow from this origin" lasts until the user switches tabs, however
// the switch happens. It is not tied to the next tool list arriving.
chrome.tabs.onActivated.addListener(() => {
  allowedOrigins = new Set();
  syncVisibility().catch(() => {});
});
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (tabId === activeTabId && (info.status === "complete" || info.url)) {
    syncVisibility(tab).catch(() => {});
  }
});
syncVisibility().catch(() => {});

interface ToolRow {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
  frameId: number;
  origin: string;
}

function renderTools(tools: unknown, message: string | undefined, url: string | undefined) {
  tbody.replaceChildren();
  thead.replaceChildren();
  toolNames.replaceChildren();
  statusDiv.textContent = message || "";
  statusDiv.hidden = !message;

  // Bridge data is page-controlled, so it is reduced to known shapes here.
  const list: ToolRow[] = (Array.isArray(tools) ? tools : [])
    .filter((item): item is Record<string, unknown> => isRecord(item) && typeof item.name === "string")
    .map((item) => {
      const frameId = typeof item.frameId === "number" && Number.isInteger(item.frameId) && item.frameId > 0 ? item.frameId : 0;
      const rawAnnotations = isRecord(item.annotations) ? item.annotations : null;
      return {
        name: String(item.name),
        description: typeof item.description === "string" ? item.description : "",
        inputSchema: isRecord(item.inputSchema) ? item.inputSchema : { type: "object", properties: {} },
        annotations: rawAnnotations
          ? {
              readOnlyHint: rawAnnotations.readOnlyHint === true,
              consequentialHint: rawAnnotations.consequentialHint === true,
              untrustedContentHint: rawAnnotations.untrustedContentHint === true,
            }
          : {},
        frameId,
        // Labelled with where the call will really go.
        origin: originByFrameId[frameId] || UNKNOWN_ORIGIN,
      };
    });

  const haveNewTools = list.length > 0 && JSON.stringify(list) !== JSON.stringify(currentTools);
  currentTools = list;

  if (toolCountBadge) {
    const count = list.length;
    toolCountBadge.textContent = `${count} ${count === 1 ? "tool" : "tools"}`;
  }

  if (!list.length) {
    const row = document.createElement("tr");
    const td = document.createElement("td");
    const note = document.createElement("i");
    td.colSpan = 100;
    note.textContent = `No tools registered yet in ${url || "this tab"}`;
    td.appendChild(note);
    row.appendChild(td);
    tbody.appendChild(row);
    inputArgsText.value = "";
    inputArgsText.disabled = true;
    toolNames.disabled = true;
    executeBtn.disabled = true;
    copyToClipboard.hidden = true;
    return;
  }

  inputArgsText.disabled = false;
  toolNames.disabled = false;
  executeBtn.disabled = false;
  copyToClipboard.hidden = false;

  const KEYS = ["name", "origin", "description", "inputSchema", "annotations"];
  for (const key of KEYS) {
    const th = document.createElement("th");
    th.textContent = key;
    thead.appendChild(th);
  }

  for (const item of list) {
    const row = document.createElement("tr");
    for (const key of KEYS) {
      const td = document.createElement("td");
      if (key === "description" && item.description) {
        const desc = item.description;
        const isLong = desc.length > 50 || desc.includes("\n");
        if (isLong) {
          const details = document.createElement("details");
          details.className = "tool-desc-collapse";
          const summary = document.createElement("summary");
          const firstLine = desc.split("\n")[0].trim();
          summary.textContent = firstLine.length > 50 ? `${firstLine.slice(0, 47)}...` : (firstLine || "description");
          summary.title = "Click to expand/collapse full description";
          const pre = document.createElement("pre");
          pre.textContent = desc;
          details.appendChild(summary);
          details.appendChild(pre);
          td.appendChild(details);
        } else {
          const pre = document.createElement("pre");
          pre.textContent = desc;
          td.appendChild(pre);
        }
      } else {
        const pre = document.createElement("pre");
        const value = key === "annotations" ? describeAnnotations(item.annotations) : (item as unknown as Record<string, unknown>)[key];
        pre.textContent = typeof value === "object" ? JSON.stringify(value, null, 2) ?? "" : String(value ?? "");
        td.appendChild(pre);
      }
      row.appendChild(td);
    }
    tbody.appendChild(row);
    const option = document.createElement("option");
    option.textContent = `"${item.name}" (${item.origin}${item.frameId ? `, frame ${item.frameId}` : ""})`;
    toolNames.appendChild(option);
  }
  updateDefaultValueForInputArgs();
  if (haveNewTools) maybeSuggest();
}

function describeAnnotations(annotations: ToolAnnotations | undefined): string {
  const source = annotations && typeof annotations === "object" ? annotations : {};
  const labels = [];
  if (source.readOnlyHint === true) labels.push("read-only");
  if (source.consequentialHint === true) labels.push("consequential");
  if (source.untrustedContentHint === true) labels.push("untrusted content");
  return labels.join(", ");
}

tbody.ondblclick = () => tbody.classList.toggle("prettify");

copyAsJSON.onclick = async () => {
  const tools = currentTools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
  await navigator.clipboard.writeText(JSON.stringify(tools, null, 2));
};

async function maybeSuggest(): Promise<void> {
  if (!settings.suggestUserPrompt) return;
  if (!currentTools.length || userPromptText.value !== lastSuggested) return;
  // A page can change its tools at any time; this keeps it from driving
  // back-to-back Gemini requests.
  if (Date.now() - lastSuggestAt < SUGGEST_INTERVAL_MS) return;
  lastSuggestAt = Date.now();
  const id = ++suggestId;
  try {
    const text = await suggestPrompt({ settings, tools: currentTools });
    if (id !== suggestId || userPromptText.value !== lastSuggested || !text) return;
    lastSuggested = text;
    userPromptText.value = text;
  } catch {
    /* ignore suggestion failures */
  }
}

userPromptText.onkeydown = (event: KeyboardEvent) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    promptBtn.click();
  }
};

let thinkingEl: HTMLElement | null = null;

const PROVIDER_DISPLAY: Record<string, { icon: string; name: string }> = Object.freeze({
  gemini: { icon: "✨", name: "Gemini" },
  openai: { icon: "⚡", name: "OpenAI" },
  custom: { icon: "🔌", name: "OpenAI-compatible" },
});

function providerDisplay(id: string): { icon: string; name: string } {
  return PROVIDER_DISPLAY[id] || { icon: "🤖", name: typeof id === "string" && id ? id : "Model" };
}

function shortenLabel(text: unknown, max = 12): string {
  const chars = [...String(text ?? "")];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
}

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const formatCount = (n: unknown): string => (isCount(n) ? n.toLocaleString() : "0");

function buildAttribution({ usage, provider, model }: { usage: TokenUsage | null | undefined; provider: string; model: string }): HTMLElement | null {
  const hasUsage = usage && typeof usage === "object" && [usage.totalTokens, usage.promptTokens, usage.completionTokens].some(isCount);
  const hasModel = typeof model === "string" && model.trim() !== "";
  if (!hasUsage && !hasModel) return null;

  const badge = document.createElement("div");
  badge.className = "msg-token-badge";
  const { icon, name } = providerDisplay(provider);
  const full = hasModel ? `${name} · ${model.trim()}` : name;

  if (provider || hasModel) {
    const chip = document.createElement("span");
    chip.className = "provider-chip";
    chip.textContent = icon;
    chip.title = full;
    chip.setAttribute("aria-label", name);
    chip.setAttribute("role", "img");
    badge.appendChild(chip);
  }
  if (hasModel) {
    const pill = document.createElement("span");
    pill.className = "model-pill";
    pill.textContent = shortenLabel(model.trim(), 12);
    pill.title = full;
    badge.appendChild(pill);
  }
  if (hasUsage) {
    const total = isCount(usage.totalTokens) ? usage.totalTokens : (usage.promptTokens || 0) + (usage.completionTokens || 0);
    const inCount = formatCount(usage.promptTokens);
    const outCount = formatCount(usage.completionTokens);
    const tokenDetails = document.createElement("span");
    tokenDetails.className = "token-badge-counts";
    tokenDetails.textContent = `${formatCount(total)} tokens (↑ ${inCount}/↓ ${outCount})`;
    tokenDetails.title = `${formatCount(total)} tokens (${inCount} in / ${outCount} out)`;
    tokenDetails.setAttribute("aria-label", tokenDetails.title);
    badge.appendChild(tokenDetails);

    if (isCount(usage.cachedTokens) && usage.cachedTokens > 0) {
      const cachedCount = formatCount(usage.cachedTokens);
      const cachedPill = document.createElement("span");
      cachedPill.className = "token-badge-cached";
      cachedPill.textContent = `♻️ ${cachedCount}`;
      cachedPill.title = `♻️ ${cachedCount} cached`;
      cachedPill.setAttribute("aria-label", `${cachedCount} cached tokens`);
      badge.appendChild(cachedPill);
    }
  }
  return badge;
}

interface ChatPayload {
  text?: string;
  usage?: TokenUsage | null;
  provider?: string;
  model?: string;
  name?: string;
  args?: unknown;
  result?: unknown;
}

function appendChatMessage(type: string, payload: string | ChatPayload) {
  const data: ChatPayload = typeof payload === "string" ? { text: payload } : payload;
  if (chatEmptyState) chatEmptyState.classList.add("is-hidden");

  if (type === "user") {
    const msg = document.createElement("div");
    msg.className = "chat-msg user-msg";
    const sender = document.createElement("div");
    sender.className = "msg-sender";
    sender.textContent = "You";
    const content = document.createElement("div");
    content.className = "msg-content";
    content.textContent = data.text ?? "";
    msg.appendChild(sender);
    msg.appendChild(content);
    chatMessages.appendChild(msg);
  } else if (type === "assistant") {
    hideThinking();
    const msg = document.createElement("div");
    msg.className = "chat-msg assistant-msg";
    const sender = document.createElement("div");
    sender.className = "msg-sender";
    sender.textContent = "Assistant";
    const textContent = data.text || "";
    const content = document.createElement("div");
    content.className = "msg-content";
    try {
      content.appendChild(renderMarkdown(document, textContent));
    } catch {
      content.textContent = textContent;
    }
    msg.appendChild(sender);
    msg.appendChild(content);

    const usage = data.usage;
    const provider = data.provider || settings.provider;
    const model = data.model || getActiveModelName();

    const badge = buildAttribution({ usage, provider, model });
    if (badge) msg.appendChild(badge);

    chatMessages.appendChild(msg);
  } else if (type === "tool_call") {
    const msg = document.createElement("div");
    msg.className = "chat-msg tool-call-msg";
    const card = document.createElement("details");
    card.className = "chat-tool-card";
    const summary = document.createElement("summary");
    summary.textContent = `⚡ Calling tool "${data.name ?? ""}"`;
    const pre = document.createElement("pre");
    pre.className = "tool-payload";
    pre.textContent = typeof data.args === "object" ? JSON.stringify(data.args, null, 2) : String(data.args || "{}");
    card.appendChild(summary);
    card.appendChild(pre);
    msg.appendChild(card);
    chatMessages.appendChild(msg);
  } else if (type === "tool_result") {
    const msg = document.createElement("div");
    msg.className = "chat-msg tool-result-msg";
    const card = document.createElement("details");
    card.className = "chat-tool-card";
    const summary = document.createElement("summary");
    summary.textContent = `✓ Tool "${data.name ?? ""}" finished`;
    const pre = document.createElement("pre");
    pre.className = "tool-payload";
    pre.textContent = typeof data.result === "string" ? data.result : JSON.stringify(data.result, null, 2);
    card.appendChild(summary);
    card.appendChild(pre);
    msg.appendChild(card);
    chatMessages.appendChild(msg);
  } else if (type === "error") {
    hideThinking();
    const msg = document.createElement("div");
    msg.className = "chat-msg error-msg";
    msg.textContent = data.text ?? "";
    chatMessages.appendChild(msg);
  }
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function showThinking() {
  hideThinking();
  if (chatEmptyState) chatEmptyState.classList.add("is-hidden");
  thinkingEl = document.createElement("div");
  thinkingEl.className = "chat-msg thinking-msg";
  const dot = document.createElement("span");
  dot.className = "thinking-dot";
  const label = document.createElement("span");
  label.textContent = "Assistant is working...";
  thinkingEl.appendChild(dot);
  thinkingEl.appendChild(label);
  chatMessages.appendChild(thinkingEl);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function hideThinking() {
  if (thinkingEl) {
    thinkingEl.remove();
    thinkingEl = null;
  }
}

promptBtn.onclick = async () => {
  try {
    await promptAI();
  } catch (error) {
    hideThinking();
    trace.push({ error: String(error) });
    appendChatMessage("error", `Error: ${errorMessage(error)}`);
  }
};

// Highlight without an AI model: the words typed in the prompt box are matched against the visible text.
if (localHighlightBtn) {
  localHighlightBtn.onclick = async () => {
    const query = userPromptText.value.trim();
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || (tab.url && !/^https?:\/\//i.test(tab.url))) throw new Error("This page cannot be highlighted.");
      if (pauses.isPaused(tab.id)) throw new Error(PAUSED_TOOL_ERROR);
      const tabId = tab.id;
      appendChatMessage("user", query || "(highlight)");
      const outcome = await llmFreeHighlight(query, async (command) => {
        const [injection] = await (chrome.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          func: pageViewInPage as unknown as () => void,
          args: [command],
        }) as Promise<chrome.scripting.InjectionResult[]>);
        return injection?.result as PageViewResult | undefined;
      });
      appendChatMessage(outcome.ok ? "assistant" : "error", outcome.ok ? outcome.message : `Error: ${outcome.message}`);
    } catch (error) {
      appendChatMessage("error", `Error: ${errorMessage(error)}`);
    }
  };
}

async function promptAI(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const text = userPromptText.value.trim();
  if (!text) return;
  userPromptText.value = "";
  lastSuggested = "";
  // History belongs to one tab: results from one origin must not travel
  // into prompts about another.
  if (historyTabId !== tab.id) {
    history = [];
    historyTabId = tab.id!;
  }
  appendChatMessage("user", text);
  showThinking();
  promptBtn.disabled = true;
  trace.push({ userPrompt: text, provider: settings.provider });
  try {
    resetWebToolBudget();
    resetDecisionToolBudget();
    resetDictionaryToolBudget();
    resetMathToolBudget();
    const budget = createPageBudget();
    let topHost = "";
    try {
      topHost = new URL(tab.url || "").hostname;
    } catch {}
    const allowedHosts = new Set([topHost, ...hostsInText(text)].filter(Boolean));
    const egress = createEgressGuard({
      allowedHosts,
      requestApproval: requestEgressApproval,
    });
    const runRead = async (args: Record<string, unknown>) => {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (active?.id !== tab.id) throw new Error("The active tab changed during this turn.");
      if (pauses.isPaused(tab.id)) throw new Error(PAUSED_TOOL_ERROR);
      budget.useRead();
      const [injection] = await (chrome.scripting.executeScript({
        target: { tabId: tab.id!, frameIds: [0] },
        func: extractPage,
        args: [{ includeSelection: true }],
      }) as Promise<chrome.scripting.InjectionResult[]>);
      const offset = typeof args.offset === "number" ? args.offset : 0;
      return pageReadResult(injection?.result, offset);
    };
    const runView = async (name: string, args: Record<string, unknown>) => {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (active?.id !== tab.id) throw new Error("The active tab changed during this turn.");
      if (pauses.isPaused(tab.id)) throw new Error(PAUSED_TOOL_ERROR);
      const command = toPageViewCommand(name, args);
      if (command.action === "read") budget.useRead();
      else budget.useTool();
      const [injection] = await (chrome.scripting.executeScript({
        target: { tabId: tab.id!, frameIds: [0] },
        func: pageViewInPage as unknown as () => void,
        args: [command],
      }) as Promise<chrome.scripting.InjectionResult[]>);
      return pageViewResult(name, injection?.result);
    };
    const paused = pauses.isPaused(tab?.id);
    const canReadPage = Boolean(tab?.id && !paused && (!tab.url || /^https?:\/\//i.test(tab.url)));
    const tools = buildAgentTools({ pageTools: paused ? [] : currentTools, settings, canReadPage });
    const res = await sendPrompt({
      settings,
      message: text,
      history,
      tools,
      executeTool: (name, inputArgs, frameId) =>
        executeRouted({
          name,
          args: inputArgs,
          frameId,
          settings,
          runPage: (name: string, inputArgs: Record<string, unknown>, frameId: number) => {
            if (pauses.isPaused(tab.id)) throw new Error(PAUSED_TOOL_ERROR);
            budget.useTool();
            return guardedExecute(tab, name, inputArgs, frameId);
          },
          runRead,
          runView,
          egress,
        }),
      log: logPrompt,
    });
    if (res?.usage) {
      trace.push({ tokenUsage: res.usage });
    }
  } finally {
    hideThinking();
    refreshProviderUi();
  }
}

resetBtn.onclick = () => {
  history = [];
  historyTabId = null;
  trace = [];
  userPromptText.value = "";
  lastSuggested = "";
  if (promptResults) promptResults.textContent = "";
  hideThinking();
  chatMessages.replaceChildren();
  if (chatEmptyState) {
    chatEmptyState.classList.remove("is-hidden");
    chatMessages.appendChild(chatEmptyState);
  }
  maybeSuggest();
};

traceBtn.onclick = async () => {
  await navigator.clipboard.writeText(JSON.stringify(trace, null, 2));
};

executeBtn.onclick = async () => {
  toolResults.textContent = "";
  toolResults.classList.remove("is-hidden");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { name, frameId } = currentTools[toolNames.selectedIndex] || {};
  try {
    const inputArgs = JSON.parse(inputArgsText.value || "{}");
    assertToolsMatchTab(tab);
    const result = await executeTool(tab.id!, name, inputArgs, frameId);
    toolResults.textContent = typeof result === "string" ? result : JSON.stringify(result, null, 2);
  } catch (error) {
    toolResults.textContent = `Error: ${errorMessage(error)}`;
  }
};

// Everything the model asks for goes through here.
// The manual Execute button does not: the user already chose the tool and arguments.
async function guardedExecute(tab: chrome.tabs.Tab, name: string, inputArgs: Record<string, unknown>, frameId: number | null | undefined) {
  assertToolsMatchTab(tab);
  const tool = findTool(name, frameId);
  if (!tool) throw new Error(`Tool "${name}" is not in the tool list for this tab.`);

  const { byFrameId } = await getFrameOrigins(tab.id!);
  originByFrameId = byFrameId;

  const safety = evaluateExecutionSafety({
    tool,
    byFrameId,
    includeCrossOriginTools: settings.includeCrossOriginTools,
    confirmToolCalls: settings.confirmToolCalls,
    allowedOrigins,
  });

  if (safety.needsApproval) {
    const choice = await requestApproval({ ...tool, origin: safety.targetOrigin }, inputArgs);
    if (choice === "always" && safety.targetOrigin !== UNKNOWN_ORIGIN) allowedOrigins.add(safety.targetOrigin);
    if (choice === "once" || choice === "always") {
      logPrompt(`User allowed tool "${name}".`);
    } else {
      throw new Error("The user declined this tool call.");
    }

    const { byFrameId: postApprovalFrames } = await getFrameOrigins(tab.id!);
    verifyPostApprovalOrigin(safety.targetOrigin, postApprovalFrames, safety.targetFrameId);
  }

  return executeTool(tab.id!, name, inputArgs, frameId, safety.expectReadOnly);
}

function assertToolsMatchTab(tab: chrome.tabs.Tab | undefined) {
  if (tab!.id !== toolsTabId) {
    throw new Error("The tool list belongs to another tab. Wait for it to refresh, then retry.");
  }
}

function findTool(name: string, frameId: number | null | undefined): WebMcpTool | undefined {
  return currentTools.find((tool) => tool.name === name && tool.frameId === (frameId || 0));
}

function requestApproval(tool: WebMcpTool, inputArgs: unknown): Promise<string> {
  return new Promise((resolve) => {
    approvalText.textContent = [
      "The model wants to run a tool that can change the page.",
      `Tool: ${tool.name}`,
      `From: ${tool.origin}`,
      "Arguments:",
    ].join("\n");
    if (approvalArgs) {
      approvalArgs.textContent = displayArgs(inputArgs);
    }
    approvalBar.classList.remove("is-hidden");
    approveAlwaysBtn.disabled = tool.origin === UNKNOWN_ORIGIN;
    const settle = (choice: string) => {
      clearTimeout(timer);
      approvalBar.classList.add("is-hidden");
      if (approvalArgs) approvalArgs.textContent = "";
      approveAlwaysBtn.disabled = false;
      settleApproval = null;
      resolve(choice);
    };
    const timer = setTimeout(() => settle("timeout"), APPROVAL_TIMEOUT_MS);
    settleApproval = settle;
  });
}

interface EgressApprovalRequest {
  kind?: string;
  tool?: { name?: string };
  urls?: string[];
  reason?: string;
  signal?: AbortSignal;
}

function requestEgressApproval({ tool, urls, reason, signal }: EgressApprovalRequest): Promise<string> {
  return new Promise((resolve) => {
    approvalText.textContent = [
      "The model wants to fetch an external URL.",
      `Tool: ${tool?.name || "web_fetch"}`,
      reason || "",
      "URLs:",
    ].filter(Boolean).join("\n");
    if (approvalArgs) {
      approvalArgs.textContent = (urls || []).join("\n");
    }
    approvalBar.classList.remove("is-hidden");
    approveAlwaysBtn.classList.add("is-hidden");
    const settle = (choice: string) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      approvalBar.classList.add("is-hidden");
      approveAlwaysBtn.classList.remove("is-hidden");
      if (approvalArgs) approvalArgs.textContent = "";
      settleApproval = null;
      resolve(choice);
    };
    const onAbort = () => settle("deny");
    if (signal) {
      if (signal.aborted) return settle("deny");
      signal.addEventListener("abort", onAbort, { once: true });
    }
    settleApproval = settle;
  });
}

function displayArgs(inputArgs: unknown): string {
  try {
    return JSON.stringify(inputArgs, null, 2) ?? String(inputArgs);
  } catch {
    return String(inputArgs);
  }
}

approveOnceBtn.onclick = () => settleApproval?.("once");
approveAlwaysBtn.onclick = () => settleApproval?.("always");
denyBtn.onclick = () => settleApproval?.("deny");

async function executeTool(tabId: number, name: string, inputArgs: Record<string, unknown>, frameId: number | null | undefined, expectReadOnly = false): Promise<unknown> {
  let toolsReady!: () => void;
  const toolsPromise = new Promise<void>((resolve) => {
    toolsReady = resolve;
  });
  let targetTabId = tabId;
  let contentScriptReadyResolve!: () => void;
  const contentScriptReadyPromise = new Promise<void>((r) => {
    contentScriptReadyResolve = r;
  });
  type RuntimeListener = Parameters<typeof chrome.runtime.onMessage.addListener>[0];
  const listener: RuntimeListener = (message, sender) => {
    const data = (message ?? {}) as { type?: string; tools?: unknown[] };
    const senderTab = sender.tab;
    if (data.type === "contentScriptReady" && senderTab) {
      const senderTabId = senderTab.id;
      if (senderTabId != null && (senderTabId === tabId || senderTab.openerTabId === tabId)) {
        targetTabId = senderTabId;
        contentScriptReadyResolve();
      }
    }
    if (data.tools && senderTab?.id === targetTabId) toolsReady();
    return undefined;
  };
  chrome.runtime.onMessage.addListener(listener);
  try {
    try {
      const result = await chrome.tabs.sendMessage(
        tabId,
        { action: "EXECUTE_TOOL", name, inputArgs, expectReadOnly: Boolean(expectReadOnly) },
        { frameId: frameId || 0 }
      );
      if (result !== null && result !== undefined) return result;
    } catch (error) {
      if (!/message channel (is )?closed/.test(errorMessage(error))) throw error;
    }
    await Promise.race([contentScriptReadyPromise, new Promise((r) => setTimeout(r, 2000))]);
    await Promise.race([toolsPromise, new Promise((r) => setTimeout(r, 2000))]);
    await waitForPageLoad(targetTabId);
    return await chrome.tabs.sendMessage(
      targetTabId,
      { action: "GET_CROSS_DOCUMENT_SCRIPT_TOOL_RESULT" },
      { frameId: targetTabId === tabId ? frameId || 0 : 0 }
    );
  } finally {
    chrome.runtime.onMessage.removeListener(listener);
  }
}

toolNames.onchange = updateDefaultValueForInputArgs;

function updateDefaultValueForInputArgs() {
  const { inputSchema } = currentTools[toolNames.selectedIndex] ?? {};
  const template = inputSchema ? generateTemplateFromSchema(inputSchema) : {};
  inputArgsText.value = JSON.stringify(template, null, 2);
}

function logPrompt(text: string, meta?: { usage?: TokenUsage | null }): void {
  if (promptResults) {
    promptResults.textContent += `${text}\n`;
    if (meta?.usage) {
      const u = meta.usage;
      const cachedPart = u.cachedTokens ? `, ${u.cachedTokens.toLocaleString()} cached` : "";
      promptResults.textContent += `[Tokens: ${(u.totalTokens ?? 0).toLocaleString()} (${(u.promptTokens ?? 0).toLocaleString()} in / ${(u.completionTokens ?? 0).toLocaleString()} out${cachedPart})]\n`;
    }
    promptResults.scrollTop = promptResults.scrollHeight;
  }

  if (!text || text.startsWith("User prompt: ")) {
    return;
  }

  const callMatch = text.match(/^AI calling tool "([^"]+)" with ([\s\S]*)$/);
  if (callMatch) {
    let args = callMatch[2];
    try {
      args = JSON.parse(args);
    } catch {}
    appendChatMessage("tool_call", { name: callMatch[1], args });
    return;
  }

  const resultMatch = text.match(/^Tool "([^"]+)" result: ([\s\S]*)$/);
  if (resultMatch) {
    appendChatMessage("tool_result", { name: resultMatch[1], result: resultMatch[2] });
    return;
  }

  if (text.startsWith("AI result: ")) {
    appendChatMessage("assistant", {
      text: text.slice(11).trim(),
      usage: meta?.usage,
      provider: settings.provider,
      model: getActiveModelName(),
    });
    return;
  }

  if (text.startsWith("Error")) {
    appendChatMessage("error", text);
    return;
  }
}

function waitForPageLoad(tabId: number): Promise<void> {
  return new Promise((resolve) => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timeoutId);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (updatedTabId: number, changeInfo: { status?: string }) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") done();
    };
    timeoutId = setTimeout(done, 5000);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs
      .get(tabId)
      .then((tab) => {
        if (tab.status === "complete") done();
      })
      .catch(done);
  });
}

document.querySelectorAll(".collapsible-header").forEach((header) => {
  header.addEventListener("click", () => {
    header.classList.toggle("collapsed");
    header.nextElementSibling?.classList.toggle("is-hidden");
  });
});
