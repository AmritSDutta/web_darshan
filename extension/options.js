import {
  loadSettings,
  saveSettings,
  PROVIDERS,
  GEMINI_TEXT_MODELS,
  THEMES,
} from "./storage.js";
import { isTrustworthyUrl } from "./utils.js";
import { testProviderConnection } from "./connection-tester.js";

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
const themeEl = document.getElementById("theme");
if (themeEl) {
  fillSelect(themeEl, THEMES, settings.theme || "aurora");
  themeEl.onchange = () => {
    applyTheme(themeEl.value);
  };
}

const fields = [
  "geminiApiKey",
  "openaiApiKey",
  "openaiBaseUrl",
  "openaiModel",
  "customBaseUrl",
  "customApiKey",
  "customModel",
];
// Each provider's key is sent to that provider's base URL.
const baseUrlIds = ["openaiBaseUrl", "customBaseUrl"];
for (const id of fields) {
  const el = document.getElementById(id);
  if (el) el.value = settings[id] || "";
}
document.getElementById("suggestUserPrompt").checked = settings.suggestUserPrompt !== false;
document.getElementById("confirmToolCalls").checked = settings.confirmToolCalls !== false;

form.onsubmit = async (event) => {
  event.preventDefault();
  clearTimeout(statusTimer);
  const insecure = baseUrlIds.find((id) => {
    const value = document.getElementById(id).value.trim();
    return value !== "" && !isTrustworthyUrl(value);
  });
  if (insecure) {
    saveStatus.textContent = "Base URLs must use https, or http on localhost. Nothing was saved.";
    return;
  }
  const patch = {
    provider: document.getElementById("provider").value,
    geminiModel: document.getElementById("geminiModel").value,
    theme: document.getElementById("theme") ? document.getElementById("theme").value : (settings.theme || "aurora"),
    suggestUserPrompt: document.getElementById("suggestUserPrompt").checked,
    confirmToolCalls: document.getElementById("confirmToolCalls").checked,
  };
  for (const id of fields) patch[id] = document.getElementById(id).value.trim();
  await saveSettings(patch);
  saveStatus.textContent = "Saved.";
  statusTimer = setTimeout(() => {
    saveStatus.textContent = "";
  }, 1600);
};

if (testConnectionBtn) {
  testConnectionBtn.onclick = async () => {
    testConnectionBtn.disabled = true;
    testConnectionStatus.classList.remove("is-hidden", "passed", "failed");
    testConnectionStatus.classList.add("testing");
    testConnectionStatus.replaceChildren();

    const spinner = document.createElement("span");
    spinner.className = "test-spinner";
    const label = document.createElement("span");
    const p = document.getElementById("provider").value;
    label.textContent = `Testing ${p}...`;
    testConnectionStatus.appendChild(spinner);
    testConnectionStatus.appendChild(label);

    const keyFieldMap = {
      gemini: "geminiApiKey",
      openai: "openaiApiKey",
      custom: "customApiKey",
    };
    const urlFieldMap = {
      openai: "openaiBaseUrl",
      custom: "customBaseUrl",
    };
    const modelFieldMap = {
      gemini: "geminiModel",
      openai: "openaiModel",
      custom: "customModel",
    };

    const keyInput = keyFieldMap[p] ? document.getElementById(keyFieldMap[p]) : null;
    const urlInput = urlFieldMap[p] ? document.getElementById(urlFieldMap[p]) : null;
    const modelInput = modelFieldMap[p] ? document.getElementById(modelFieldMap[p]) : null;

    try {
      const res = await testProviderConnection({
        provider: p,
        apiKey: keyInput ? keyInput.value.trim() : "",
        baseUrl: urlInput ? urlInput.value.trim() : "",
        model: modelInput ? modelInput.value.trim() : "",
      });
      testConnectionStatus.className = "test-status-box passed";
      testConnectionStatus.textContent = `✓ Connected in ${res.latencyMs}ms: "${res.reply}"`;
    } catch (err) {
      testConnectionStatus.className = "test-status-box failed";
      testConnectionStatus.textContent = `✕ Connection failed: ${err.message || String(err)}`;
    } finally {
      testConnectionBtn.disabled = false;
    }
  };
}
