import {
  loadSettings,
  saveSettings,
  PROVIDERS,
  GEMINI_TEXT_MODELS,
  GEMINI_DECISION_MODELS,
  JEV_MODELS,
  THEMES,
} from "./storage.js";
import { isTrustworthyUrl } from "./utils.js";
import { testProviderConnection, testWebConnection, testDecisionConnection } from "./connection-tester.js";

const form = document.getElementById("settingsForm");
const saveStatus = document.getElementById("saveStatus");
const testConnectionBtn = document.getElementById("testConnectionBtn");
const testConnectionStatus = document.getElementById("testConnectionStatus");

function applyTheme(theme) {
  const t = theme || "aurora";
  document.documentElement.setAttribute("data-theme", t);
  document.body.setAttribute("data-theme", t);
}

const settings = await loadSettings();
applyTheme(settings.theme);
let statusTimer;

function fillSelect(el, values, current) {
  if (!el) return;
  for (const value of values) {
    const option = document.createElement("option");
    option.value = typeof value === "string" ? value : value.id;
    option.textContent = typeof value === "string" ? value : value.label;
    el.appendChild(option);
  }
  el.value = current;
}

fillSelect(document.getElementById("provider"), PROVIDERS, settings.provider);
fillSelect(document.getElementById("geminiModel"), GEMINI_TEXT_MODELS, settings.geminiModel);
fillSelect(document.getElementById("jevDecisionModel"), JEV_MODELS, settings.jevDecisionModel || "jev-1.14");
fillSelect(document.getElementById("decisionGeminiModel"), GEMINI_DECISION_MODELS, settings.decisionGeminiModel || "gemini-decision-1");

const themeEl = document.getElementById("theme");
if (themeEl) {
  fillSelect(themeEl, THEMES, settings.theme || "aurora");
  themeEl.onchange = () => applyTheme(themeEl.value);
}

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
];
const baseUrlIds = ["openaiBaseUrl", "customBaseUrl"];
for (const id of fields) {
  const el = document.getElementById(id);
  if (el) el.value = settings[id] ?? "";
}

document.getElementById("suggestUserPrompt").checked = settings.suggestUserPrompt !== false;
document.getElementById("confirmToolCalls").checked = settings.confirmToolCalls !== false;
document.getElementById("webSearchEnabled").checked = settings.webSearchEnabled === true;
document.getElementById("webSearchProvider").value = settings.webSearchProvider || "none";
document.getElementById("decisionProvider").value =
  settings.decisionProvider && settings.decisionProvider !== "jev" ? settings.decisionProvider : "none";
document.getElementById("decisionAsTool").checked = settings.decisionAsTool === true;

// --- Tab navigation ---
const tabs = [...document.querySelectorAll(".settings-tab")];
const tabPanels = tabs.map((t) => document.getElementById(t.getAttribute("aria-controls")));
let activeTab = 0;

function showTab(index, { focus = false } = {}) {
  activeTab = (index + tabs.length) % tabs.length;
  tabs.forEach((tab, i) => {
    const on = i === activeTab;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    if (tabPanels[i]) tabPanels[i].hidden = !on;
  });
  if (testConnectionStatus) testConnectionStatus.classList.add("is-hidden");
  if (focus) tabs[activeTab]?.focus?.();
}

tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => showTab(i));
});

const tabList = document.querySelector(".settings-tabs");
tabList?.addEventListener("keydown", (event) => {
  const next = { ArrowRight: activeTab + 1, ArrowLeft: activeTab - 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  showTab(next, { focus: true });
});

// --- Secret show/hide toggles ---
for (const btn of document.querySelectorAll(".toggle-secret-btn")) {
  btn.addEventListener("click", () => {
    const target = document.getElementById(btn.dataset.target);
    if (target) target.type = target.type === "password" ? "text" : "password";
  });
}

// --- Contextual panel visibility & live badges ---
function setBadge(id, isSet, optional = false) {
  const node = document.getElementById(id);
  if (!node) return;
  node.textContent = isSet ? "configured" : optional ? "keyless" : "not configured";
  node.className = `status-badge ${isSet || optional ? "ok" : "warn"}`;
}

function val(id) {
  return document.getElementById(id)?.value.trim() || "";
}

function refreshVisibility() {
  const llm = val("provider");
  for (const el of document.querySelectorAll("[data-llm-panel]")) {
    el.hidden = el.dataset.llmPanel !== llm;
  }
  setBadge("badge-llm-gemini", Boolean(val("geminiApiKey")));
  setBadge("badge-llm-openai", Boolean(val("openaiApiKey")));
  setBadge("badge-llm-custom", Boolean(val("customBaseUrl")));

  const web = val("webSearchProvider");
  for (const el of document.querySelectorAll("[data-web-panel]")) {
    el.hidden = el.dataset.webPanel !== web;
  }
  setBadge("badge-web-tavily", Boolean(val("tavilyApiKey")), true);
  setBadge("badge-web-firecrawl", Boolean(val("firecrawlApiKey")));
  setBadge("badge-web-tinyfish", Boolean(val("tinyfishApiKey")));

  const dec = val("decisionProvider");
  for (const el of document.querySelectorAll("[data-decision-panel]")) {
    el.hidden = el.dataset.decisionPanel !== dec;
  }
  setBadge("badge-dec-jev", Boolean(val("jevApiKey")));
  setBadge("badge-dec-gemini", Boolean(val("geminiApiKey")));
  setBadge("badge-dec-openai", Boolean(val("openaiApiKey")));
}

form.addEventListener("input", refreshVisibility);
form.addEventListener("change", refreshVisibility);
showTab(0);
refreshVisibility();

// --- Save ---
form.onsubmit = async (event) => {
  event.preventDefault();
  clearTimeout(statusTimer);
  const insecure = baseUrlIds.find((id) => {
    const value = val(id);
    return value !== "" && !isTrustworthyUrl(value);
  });
  if (insecure) {
    saveStatus.textContent = "Base URLs must use https, or http on localhost. Nothing was saved.";
    return;
  }
  const patch = {
    provider: val("provider"),
    geminiModel: val("geminiModel"),
    theme: themeEl ? themeEl.value : (settings.theme || "aurora"),
    suggestUserPrompt: document.getElementById("suggestUserPrompt").checked,
    confirmToolCalls: document.getElementById("confirmToolCalls").checked,
    webSearchEnabled: document.getElementById("webSearchEnabled").checked,
    webSearchProvider: val("webSearchProvider") || "none",
    decisionProvider: val("decisionProvider") || "none",
    jevDecisionModel: val("jevDecisionModel") || "jev-1.14",
    decisionGeminiModel: val("decisionGeminiModel") || "gemini-decision-1",
    decisionAsTool: document.getElementById("decisionAsTool").checked,
  };
  for (const id of fields) {
    const el = document.getElementById(id);
    if (!el) continue;
    patch[id] = id === "maxWebResults" ? Math.min(10, Math.max(1, Number(el.value) || 5)) : el.value.trim();
  }
  await saveSettings(patch);
  saveStatus.textContent = "Saved.";
  statusTimer = setTimeout(() => {
    saveStatus.textContent = "";
  }, 1600);
};

// --- Active-tab connection probe ---
function readFormSnapshot() {
  const out = { ...settings };
  for (const id of fields) {
    const el = document.getElementById(id);
    if (el) out[id] = id === "maxWebResults" ? (Number(el.value) || 5) : el.value.trim();
  }
  out.provider = val("provider");
  out.geminiModel = val("geminiModel");
  out.webSearchEnabled = document.getElementById("webSearchEnabled").checked;
  out.webSearchProvider = val("webSearchProvider") || "none";
  out.decisionProvider = val("decisionProvider") || "none";
  out.jevDecisionModel = val("jevDecisionModel") || "jev-1.14";
  out.decisionGeminiModel = val("decisionGeminiModel") || "gemini-decision-1";
  out.decisionAsTool = document.getElementById("decisionAsTool").checked;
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
      if (activeTab === 0) {
        const p = snap.provider;
        const keyMap = { gemini: snap.geminiApiKey, openai: snap.openaiApiKey, custom: snap.customApiKey };
        const urlMap = { openai: snap.openaiBaseUrl, custom: snap.customBaseUrl };
        const modelMap = { gemini: snap.geminiModel, openai: snap.openaiModel, custom: snap.customModel };
        const res = await testProviderConnection({
          provider: p,
          apiKey: keyMap[p] || "",
          baseUrl: urlMap[p] || "",
          model: modelMap[p] || "",
        });
        testConnectionStatus.className = "test-status-box passed";
        testConnectionStatus.textContent = `✓ Connected in ${res.latencyMs}ms: "${res.reply}"`;
      } else if (activeTab === 1) {
        const res = await testWebConnection(snap);
        testConnectionStatus.className = res.ok ? "test-status-box passed" : "test-status-box failed";
        testConnectionStatus.textContent = res.ok
          ? `✓ Passed (${res.latencyMs}ms): ${res.detail}`
          : `✕ Failed: ${res.detail}`;
      } else {
        const res = await testDecisionConnection(snap);
        testConnectionStatus.className = res.ok ? "test-status-box passed" : "test-status-box failed";
        testConnectionStatus.textContent = res.ok
          ? `✓ Passed (${res.latencyMs}ms): ${res.detail}`
          : `✕ Failed: ${res.detail}`;
      }
    } catch (err) {
      testConnectionStatus.className = "test-status-box failed";
      testConnectionStatus.textContent = `✕ Connection failed: ${err?.message || String(err)}`;
    } finally {
      testConnectionBtn.disabled = false;
    }
  };
}
