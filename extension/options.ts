import { initGraphSection } from "./darshan_kgraph/options/graph-section.ts";
import { initArchiveSection } from "./darshan_kgraph/options/archive-section.ts";
import { initSessionViewSection } from "./darshan_kgraph/options/session-view-section.ts";
import { initMemorySection } from "./darshan_kgraph/options/memory-section.ts";
import { initHelpSection } from "./darshan_kgraph/options/help-section.ts";
import { confirmDialog } from "./darshan_kgraph/options/confirm-dialog.ts";
import { initSessionsSection } from "./darshan_kgraph/options/sessions-section.ts";
import { initPageTabs, nextTabIndex, setPageTabDisabled } from "./darshan_kgraph/options/page-tabs.ts";
import { optionsBus } from "./darshan_kgraph/options/bus.ts";
import { warnIfStale } from "./build-check.ts";
import { loadPastSettings, savePastSettings, clampThreshold } from "./darshan_kgraph/past-settings.ts";
import { clearWithArchive, loadRetentionDays, saveRetentionDays, clampRetention } from "./darshan_kgraph/archive/flow.ts";
import { announceArchiveChange, pageArchive } from "./darshan_kgraph/archive/shared.ts";
import { registerThisPage } from "./darshan_kgraph/page-root.ts";
import { asPersona } from "./prompts/index.ts";
import { createSessionStore } from "./darshan_kgraph/store/session-store.ts";
import {
  getConfiguredKeys,
  isSensitiveKey,
  loadKey,
  loadSettings,
  saveSettings,
  selectedKeyNames,
  PROVIDERS,
  GEMINI_TEXT_MODELS,
  GEMINI_DECISION_MODELS,
  JEV_MODELS,
  type SensitiveKey,
} from "./storage.ts";
import { isTrustworthyUrl } from "./utils.ts";
import { testProviderConnection, testWebConnection, testDecisionConnection } from "./connection-tester.ts";
import { createSaveGate, nothingToTest, SAVE_LOCKED_HINT } from "./save-gate.ts";
import type { DecisionProvider, ExtensionSettings, HighlightMode, ProviderId, WebSearchProvider } from "./types.ts";

const $id = (id: string): any => document.getElementById(id);

function asProviderId(value: string): ProviderId {
  return value === "openai" || value === "custom" ? value : "gemini";
}
function asWebSearchProvider(value: string): WebSearchProvider {
  return value === "tavily" || value === "firecrawl" || value === "tinyfish" ? value : "none";
}
function asDecisionProvider(value: string): DecisionProvider {
  return value === "jev" || value === "gemini" || value === "openai" ? value : "none";
}
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const form = $id("settingsForm") as HTMLFormElement;
const saveStatus = $id("saveStatus") as HTMLElement;
const testConnectionBtn = $id("testConnectionBtn") as HTMLButtonElement;
const testConnectionStatus = $id("testConnectionStatus") as HTMLElement;
// Save opens after a successful Test Connection; an edit or a save closes it again.
const saveGate = createSaveGate($id("saveSettingsBtn") as HTMLButtonElement);

function applyTheme(theme?: string) {
  const t = theme || "aurora";
  document.documentElement.setAttribute("data-theme", t);
  document.body.setAttribute("data-theme", t);
}

const settings: ExtensionSettings = await loadSettings();
const configuredKeys = await getConfiguredKeys();
const loadedOrEditedKeys = new Set<SensitiveKey>(selectedKeyNames(settings));
const loadingKeys = new Set<SensitiveKey>();
applyTheme(settings.theme);
let statusTimer: ReturnType<typeof setTimeout> | undefined;

function fillSelect(el: HTMLSelectElement | null, values: readonly (string | { id: string; label: string })[], current: string) {
  if (!el) return;
  for (const value of values) {
    const option = document.createElement("option");
    option.value = typeof value === "string" ? value : value.id;
    option.textContent = typeof value === "string" ? value : value.label;
    el.appendChild(option);
  }
  el.value = current;
}

fillSelect($id("provider"), PROVIDERS, settings.provider);
fillSelect($id("geminiModel"), GEMINI_TEXT_MODELS, settings.geminiModel);
fillSelect($id("jevDecisionModel"), JEV_MODELS, settings.jevDecisionModel || "jev-1.14");
fillSelect($id("decisionGeminiModel"), GEMINI_DECISION_MODELS, settings.decisionGeminiModel || "gemini-decision-1");

// The theme is chosen in the side panel header; keep this page in step with it.
chrome.storage.onChanged.addListener((changes, area) => {
  const next = changes.theme?.newValue;
  if (area === "local" && typeof next === "string") applyTheme(next);
});

const HIGHLIGHT_HINTS: Record<HighlightMode, string> = {
  local:
    "Matches the words you type against the visible text on this device. Nothing is sent to a provider and no API key is needed. It finds your words and their inflections, not synonyms.",
  llm:
    "The AI model reads the visible text and picks related words, lines or paragraphs by meaning. The visible text is sent to your selected provider.",
};
const highlightRadios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="highlightMode"]'));
const highlightHint = $id("highlightModeHint");
const selectedHighlightMode = (): HighlightMode => (highlightRadios.find((r) => r.checked)?.value === "llm" ? "llm" : "local");
const showHighlightHint = () => {
  highlightHint.textContent = HIGHLIGHT_HINTS[selectedHighlightMode()];
};
for (const radio of highlightRadios) radio.onchange = showHighlightHint;

const fields = [
  "geminiApiKey",
  "openaiApiKey",
  "openaiBaseUrl",
  "openaiModel",
  "customBaseUrl",
  "customApiKey",
  "customModel",
  "tavilyApiKey",
  "firecrawlApiKey",
  "tinyfishApiKey",
  "maxWebResults",
  "jevApiKey",
  "decisionOpenaiModel",
] as const;
const baseUrlIds = ["openaiBaseUrl", "customBaseUrl"] as const;
for (const id of fields) {
  const el = $id(id) as HTMLInputElement | null;
  if (!el) continue;
  if (isSensitiveKey(id)) {
    if (loadedOrEditedKeys.has(id)) {
      el.value = String(settings[id] ?? "");
    } else {
      el.value = "";
      if (configuredKeys.has(id)) el.placeholder = "Saved (select provider to load, or type to replace)";
    }
    el.addEventListener("input", () => loadedOrEditedKeys.add(id));
  } else {
    el.value = String(settings[id] ?? "");
  }
}

($id("suggestUserPrompt") as HTMLInputElement).checked = settings.suggestUserPrompt !== false;
($id("confirmToolCalls") as HTMLInputElement).checked = settings.confirmToolCalls !== false;
for (const radio of highlightRadios) radio.checked = radio.value === (settings.highlightMode === "llm" ? "llm" : "local");
showHighlightHint();
($id("webSearchEnabled") as HTMLInputElement).checked = settings.webSearchEnabled === true;
($id("webSearchProvider") as HTMLSelectElement).value = settings.webSearchProvider || "none";
$id("decisionProvider").value =
  settings.decisionProvider && settings.decisionProvider !== "jev" ? settings.decisionProvider : "none";
($id("decisionAsTool") as HTMLInputElement).checked = settings.decisionAsTool === true;

// --- Tab navigation: one roving-tabindex controller for the provider strip and Additional Settings ---
let activeTab = 0;

function bindTabStrip(container: HTMLElement, onShow?: (index: number) => void) {
  const tabs = [...container.querySelectorAll<HTMLButtonElement>(".settings-tab")];
  const panels = tabs.map((tab) => $id(tab.getAttribute("aria-controls") || "") as HTMLElement | null);
  const list = container.querySelector(".settings-tabs") as HTMLElement | null;
  let active = 0;

  const show = (index: number, focus = false) => {
    active = (index + tabs.length) % tabs.length;
    tabs.forEach((tab, i) => {
      const on = i === active;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      const panel = panels[i];
      if (panel) panel.hidden = !on;
    });
    onShow?.(active);
    if (focus) tabs[active]?.focus?.();
  };

  tabs.forEach((tab, i) => tab.addEventListener("click", () => show(i)));
  list?.addEventListener("keydown", (event: KeyboardEvent) => {
    const next = nextTabIndex(event.key, active, tabs.length);
    if (next === null) return;
    event.preventDefault();
    show(next, true);
  });

  return { show };
}

const providerTabStrip = bindTabStrip(form, (index) => {
  activeTab = index;
  testConnectionStatus?.classList.add("is-hidden");
});

// --- Secret show/hide toggles ---
for (const btn of document.querySelectorAll<HTMLButtonElement>(".toggle-secret-btn")) {
  btn.addEventListener("click", () => {
    const target = $id(btn.dataset.target || "") as HTMLInputElement | null;
    if (target) target.type = target.type === "password" ? "text" : "password";
  });
}

// --- Contextual panel visibility & live badges ---
function setBadge(id: string, isSet: boolean, optional = false) {
  const node = $id(id);
  if (!node) return;
  node.textContent = isSet ? "configured" : optional ? "keyless" : "not configured";
  node.className = `status-badge ${isSet || optional ? "ok" : "warn"}`;
}

function val(id: string): string {
  return ($id(id) as HTMLInputElement | HTMLSelectElement | null)?.value.trim() || "";
}

function hasKey(key: SensitiveKey): boolean {
  return loadedOrEditedKeys.has(key) ? Boolean(val(key)) : configuredKeys.has(key);
}

function ensureSelectedKeysLoaded() {
  const selected = selectedKeyNames({
    provider: asProviderId(val("provider")),
    webSearchEnabled: ($id("webSearchEnabled") as HTMLInputElement).checked,
    webSearchProvider: asWebSearchProvider(val("webSearchProvider") || "none"),
    decisionProvider: asDecisionProvider(val("decisionProvider") || "none"),
  });
  for (const key of selected) {
    if (loadedOrEditedKeys.has(key) || !configuredKeys.has(key) || loadingKeys.has(key)) continue;
    loadingKeys.add(key);
    void loadKey(key)
      .then((decrypted) => {
        const el = $id(key) as HTMLInputElement | null;
        if (el && !loadedOrEditedKeys.has(key)) el.value = decrypted;
        loadedOrEditedKeys.add(key);
        refreshVisibility();
      })
      .finally(() => loadingKeys.delete(key));
  }
}

function refreshVisibility() {
  ensureSelectedKeysLoaded();
  const llm = val("provider");
  for (const el of document.querySelectorAll<HTMLElement>("[data-llm-panel]")) {
    el.hidden = el.dataset.llmPanel !== llm;
  }
  setBadge("badge-llm-gemini", hasKey("geminiApiKey"));
  setBadge("badge-llm-openai", hasKey("openaiApiKey"));
  setBadge("badge-llm-custom", Boolean(val("customBaseUrl")));

  const web = val("webSearchProvider");
  for (const el of document.querySelectorAll<HTMLElement>("[data-web-panel]")) {
    el.hidden = el.dataset.webPanel !== web;
  }
  setBadge("badge-web-tavily", hasKey("tavilyApiKey"), true);
  setBadge("badge-web-firecrawl", hasKey("firecrawlApiKey"));
  setBadge("badge-web-tinyfish", hasKey("tinyfishApiKey"));

  const dec = val("decisionProvider");
  for (const el of document.querySelectorAll<HTMLElement>("[data-decision-panel]")) {
    el.hidden = el.dataset.decisionPanel !== dec;
  }
  setBadge("badge-dec-jev", hasKey("jevApiKey"));
  setBadge("badge-dec-gemini", hasKey("geminiApiKey"));
  setBadge("badge-dec-openai", hasKey("openaiApiKey"));
}

form.addEventListener("input", refreshVisibility);
form.addEventListener("change", refreshVisibility);
form.addEventListener("input", () => saveGate.close());
form.addEventListener("change", () => saveGate.close());
providerTabStrip.show(0);
refreshVisibility();

// --- Save ---
form.onsubmit = async (event: SubmitEvent) => {
  event.preventDefault();
  clearTimeout(statusTimer);
  if (!saveGate.isOpen()) {
    saveStatus.textContent = SAVE_LOCKED_HINT;
    return;
  }
  const insecure = baseUrlIds.find((id) => {
    const value = val(id);
    return value !== "" && !isTrustworthyUrl(value);
  });
  if (insecure) {
    saveStatus.textContent = "Base URLs must use https, or http on localhost. Nothing was saved.";
    return;
  }
  const patch: Partial<ExtensionSettings> = {
    provider: asProviderId(val("provider")),
    geminiModel: val("geminiModel"),
    suggestUserPrompt: $id("suggestUserPrompt").checked,
    confirmToolCalls: $id("confirmToolCalls").checked,
    webSearchEnabled: $id("webSearchEnabled").checked,
    webSearchProvider: asWebSearchProvider(val("webSearchProvider") || "none"),
    decisionProvider: asDecisionProvider(val("decisionProvider") || "none"),
    jevDecisionModel: val("jevDecisionModel") || "jev-1.14",
    decisionGeminiModel: val("decisionGeminiModel") || "gemini-decision-1",
    decisionAsTool: $id("decisionAsTool").checked,
  };
  for (const id of fields) {
    const el = $id(id);
    if (!el) continue;
    if (id === "maxWebResults") {
      const clamped = Math.min(10, Math.max(1, Number(el.value) || 5));
      patch.maxWebResults = clamped;
      el.value = String(clamped);
    } else if (isSensitiveKey(id) && !loadedOrEditedKeys.has(id) && el.value.trim() === "") {
      continue;
    } else {
      const trimmed = el.value.trim();
      patch[id] = trimmed;
      if (isSensitiveKey(id)) {
        if (trimmed) configuredKeys.add(id);
        else configuredKeys.delete(id);
      }
    }
  }
  await saveSettings(patch);
  saveGate.close();
  saveStatus.textContent = "Saved.";
  statusTimer = setTimeout(() => {
    saveStatus.textContent = "";
  }, 1600);
};

// --- Saved conversations ---
const personaRadios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="persona"]'));
for (const radio of personaRadios) radio.checked = radio.value === asPersona(settings.persona);
const selectedPersona = () => asPersona(personaRadios.find((r) => r.checked)?.value);
const saveConversationsBox = $id("saveConversations") as HTMLInputElement;
saveConversationsBox.checked = settings.saveConversations !== false;
const ontologyContextBox = $id("kgraphOntologyContext") as HTMLInputElement;
const pastEnabledBox = $id("pastSearchEnabled") as HTMLInputElement;
const pastThresholdInput = $id("pastSearchThreshold") as HTMLInputElement;
const retentionInput = $id("archiveRetentionDays") as HTMLInputElement;
void loadRetentionDays().then((d) => (retentionInput.value = String(d)));
void loadPastSettings().then((p) => {
  pastEnabledBox.checked = p.enabled;
  pastThresholdInput.value = String(p.threshold);
});
ontologyContextBox.checked = settings.kgraphOntologyContext !== false;
const clearConversationsStatus = $id("clearConversationsStatus") as HTMLElement;
$id("clearConversationsBtn").onclick = async () => {
  if (!(await confirmDialog({ title: "Delete all saved conversations?", message: "Sessions with an ontology are kept in the archive, and archived sessions older than the retention period are removed. This cannot be undone.", confirmLabel: "Delete conversations", danger: true }))) return;
  clearConversationsStatus.textContent = "Clearing…";
  try {
    const store = await createSessionStore();
    try {
      const result = await clearWithArchive({ store, archive: pageArchive(), retentionDays: await loadRetentionDays() });
      clearConversationsStatus.textContent = result.notice;
      announceArchiveChange();
    } finally {
      store.close();
    }
  } catch (error) {
    clearConversationsStatus.textContent = `Could not clear: ${error instanceof Error ? error.message : "storage error"}`;
  }
};

// --- Additional Settings: its own Save ---
const additionalForm = $id("additionalForm") as HTMLFormElement;
const additionalSaveStatus = $id("additionalSaveStatus") as HTMLElement;
let additionalTimer: ReturnType<typeof setTimeout> | undefined;
additionalForm.onsubmit = async (event: SubmitEvent) => {
  event.preventDefault();
  clearTimeout(additionalTimer);
  await saveSettings({ highlightMode: selectedHighlightMode(), saveConversations: saveConversationsBox.checked, kgraphOntologyContext: ontologyContextBox.checked, persona: selectedPersona() });
  await savePastSettings({ enabled: pastEnabledBox.checked, threshold: clampThreshold(pastThresholdInput.value) });
  await saveRetentionDays(clampRetention(retentionInput.value));
  retentionInput.value = String(clampRetention(retentionInput.value));
  pastThresholdInput.value = String(clampThreshold(pastThresholdInput.value));
  additionalSaveStatus.textContent = "Saved.";
  additionalTimer = setTimeout(() => {
    additionalSaveStatus.textContent = "";
  }, 1600);
};

bindTabStrip(additionalForm);

// --- Close this options tab ---
$id("closeOptionsBtn").onclick = async () => {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab?.id !== undefined) {
      await chrome.tabs.remove(tab.id);
      return;
    }
  } catch {
    /* fall back to window.close() */
  }
  window.close();
};

// --- Active-tab connection probe ---
function readFormSnapshot(): ExtensionSettings {
  const out: ExtensionSettings = { ...settings };
  for (const id of fields) {
    const el = $id(id);
    if (!el) continue;
    if (id === "maxWebResults") out.maxWebResults = Number(el.value) || 5;
    else out[id] = el.value.trim();
  }
  out.provider = asProviderId(val("provider"));
  out.geminiModel = val("geminiModel");
  out.webSearchEnabled = ($id("webSearchEnabled") as HTMLInputElement).checked;
  out.webSearchProvider = asWebSearchProvider(val("webSearchProvider") || "none");
  out.decisionProvider = asDecisionProvider(val("decisionProvider") || "none");
  out.jevDecisionModel = val("jevDecisionModel") || "jev-1.14";
  out.decisionGeminiModel = val("decisionGeminiModel") || "gemini-decision-1";
  out.decisionAsTool = ($id("decisionAsTool") as HTMLInputElement).checked;
  return out;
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
    const snap = readFormSnapshot();
    const tabLabels = [snap.provider, snap.webSearchProvider, snap.decisionProvider];
    label.textContent = `Testing ${tabLabels[activeTab]}...`;
    testConnectionStatus.append(spinner, label);

    try {
      const skip = nothingToTest(snap, activeTab);
      if (skip) {
        testConnectionStatus.className = "test-status-box passed";
        testConnectionStatus.textContent = `✓ ${skip}`;
        saveGate.open();
      } else if (activeTab === 0) {
        const p = snap.provider;
        const keyMap: Record<string, string> = { gemini: snap.geminiApiKey, openai: snap.openaiApiKey, custom: snap.customApiKey };
        const urlMap: Record<string, string> = { openai: snap.openaiBaseUrl, custom: snap.customBaseUrl };
        const modelMap: Record<string, string> = { gemini: snap.geminiModel, openai: snap.openaiModel, custom: snap.customModel };
        const res = await testProviderConnection({
          provider: p,
          apiKey: keyMap[p] || "",
          baseUrl: urlMap[p] || "",
          model: modelMap[p] || "",
          persona: settings.persona,
        });
        testConnectionStatus.className = "test-status-box passed";
        testConnectionStatus.textContent = `✓ Connected in ${res.latencyMs}ms: "${res.reply}"`;
        saveGate.open();
      } else if (activeTab === 1) {
        const res = await testWebConnection(snap);
        if (res.ok) saveGate.open();
        testConnectionStatus.className = res.ok ? "test-status-box passed" : "test-status-box failed";
        testConnectionStatus.textContent = res.ok
          ? `✓ Passed (${res.latencyMs}ms): ${res.detail}`
          : `✕ Failed: ${res.detail}`;
      } else {
        const res = await testDecisionConnection(snap);
        if (res.ok) saveGate.open();
        testConnectionStatus.className = res.ok ? "test-status-box passed" : "test-status-box failed";
        testConnectionStatus.textContent = res.ok
          ? `✓ Passed (${res.latencyMs}ms): ${res.detail}`
          : `✕ Failed: ${res.detail}`;
      }
    } catch (err) {
      testConnectionStatus.className = "test-status-box failed";
      testConnectionStatus.textContent = `✕ Connection failed: ${errorMessage(err)}`;
    } finally {
      testConnectionBtn.disabled = false;
    }
  };
}

// The options page is an extension page: it never counts as the page the user is on.
registerThisPage();
initSessionsSection(document);
initGraphSection(document);
initArchiveSection(document);
initSessionViewSection(document);
initMemorySection(document);
initHelpSection(document);
initPageTabs(document);
const syncGraphTab = (id: string | null) =>
  setPageTabDisabled(document, "graph", !id, "Select a session on the Sessions tab first");
syncGraphTab(optionsBus.active());
optionsBus.onActive(syncGraphTab);
void warnIfStale(document, "options.html");
