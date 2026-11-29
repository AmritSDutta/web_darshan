import {
  loadSettings,
  saveSettings,
  PROVIDERS,
  GEMINI_TEXT_MODELS,
  GEMINI_LIVE_MODELS,
  GEMINI_VOICES,
} from "./storage.js";
import { isTrustworthyUrl } from "./utils.js";

const form = document.getElementById("settingsForm");
const saveStatus = document.getElementById("saveStatus");
const settings = await loadSettings();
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
fillSelect(document.getElementById("geminiLiveModel"), GEMINI_LIVE_MODELS, settings.geminiLiveModel);
fillSelect(document.getElementById("geminiVoice"), GEMINI_VOICES, settings.geminiVoice);

const fields = [
  "geminiApiKey",
  "openaiApiKey",
  "openaiBaseUrl",
  "openaiModel",
  "anthropicApiKey",
  "anthropicModel",
  "ollamaBaseUrl",
  "ollamaModel",
  "customBaseUrl",
  "customApiKey",
  "customModel",
];
// Each provider's key is sent to that provider's base URL.
const baseUrlIds = ["openaiBaseUrl", "ollamaBaseUrl", "customBaseUrl"];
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
    geminiLiveModel: document.getElementById("geminiLiveModel").value,
    geminiVoice: document.getElementById("geminiVoice").value,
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
