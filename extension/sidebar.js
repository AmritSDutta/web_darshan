import { getAllFrameOrigins } from "./utils.js";
import { generateTemplateFromSchema } from "./schema.js";
import { loadSettings, saveSettings, PROVIDERS, providerReady } from "./storage.js";
import { sendPrompt, suggestPrompt } from "./providers.js";
import { initGeminiLive, updateLiveTools } from "./gemini-live.js";

const statusDiv = document.getElementById("status");
const tbody = document.getElementById("tableBody");
const thead = document.getElementById("tableHeaderRow");
const copyToClipboard = document.getElementById("copyToClipboard");
const copyAsJSON = document.getElementById("copyAsJSON");
const toolNames = document.getElementById("toolNames");
const inputArgsText = document.getElementById("inputArgsText");
const executeBtn = document.getElementById("executeBtn");
const toolResults = document.getElementById("toolResults");
const userPromptText = document.getElementById("userPromptText");
const promptBtn = document.getElementById("promptBtn");
const traceBtn = document.getElementById("traceBtn");
const resetBtn = document.getElementById("resetBtn");
const promptResults = document.getElementById("promptResults");
const micBtn = document.getElementById("micBtn");
const providerSelect = document.getElementById("providerSelect");
const providerStatus = document.getElementById("providerStatus");
const openOptionsBtn = document.getElementById("openOptionsBtn");

let currentTools = [];
let settings = await loadSettings();
let history = [];
let trace = [];
let lastSuggested = "";
let suggestId = 0;

for (const provider of PROVIDERS) {
  const option = document.createElement("option");
  option.value = provider.id;
  option.textContent = provider.label;
  providerSelect.appendChild(option);
}
providerSelect.value = settings.provider;

function refreshProviderUi() {
  const ready = providerReady(settings);
  promptBtn.disabled = !ready;
  resetBtn.disabled = !ready;
  providerStatus.textContent = ready ? settings.provider : "not configured";
  providerStatus.classList.toggle("ok", ready);
}

refreshProviderUi();

providerSelect.onchange = async () => {
  settings.provider = providerSelect.value;
  await saveSettings({ provider: settings.provider });
  history = [];
  refreshProviderUi();
};

openOptionsBtn.onclick = () => chrome.runtime.openOptionsPage();

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return;
  settings = await loadSettings();
  providerSelect.value = settings.provider;
  refreshProviderUi();
});

(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const fromOrigins = await getAllFrameOrigins(tab.id);
    await chrome.tabs.sendMessage(tab.id, { action: "LIST_TOOLS", fromOrigins }, { frameId: 0 });
  } catch (error) {
    statusDiv.textContent = error.message || String(error);
    statusDiv.hidden = false;
    copyToClipboard.hidden = true;
  }
})();

chrome.runtime.onMessage.addListener(async ({ message, tools, url, type, tabId }, sender) => {
  if (type === "toolsChanged") {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const fromOrigins = await getAllFrameOrigins(tab.id);
    chrome.tabs.sendMessage(tab.id, { action: "LIST_TOOLS", fromOrigins }, { frameId: 0 }).catch(() => {});
    return;
  }
  if (type) return;
  if (sender.frameId && sender.frameId !== 0) return;
  if (!message && !tools) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (sender.tab && sender.tab.id !== tab.id) return;
  if (tabId && tabId !== tab.id) return;
  renderTools(tools, message, url || tab.url);
});

function renderTools(tools, message, url) {
  tbody.innerHTML = "";
  thead.innerHTML = "";
  toolNames.innerHTML = "";
  statusDiv.textContent = message || "";
  statusDiv.hidden = !message;

  const haveNewTools = JSON.stringify(currentTools) !== JSON.stringify(tools);
  currentTools = tools || [];
  if (haveNewTools) updateLiveTools();

  if (!tools || tools.length === 0) {
    const row = document.createElement("tr");
    row.innerHTML = `<td colspan="100%"><i>No tools registered yet in ${url || "this tab"}</i></td>`;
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

  const KEYS = ["name", "description", "inputSchema", "annotations"];
  KEYS.forEach((key) => {
    const th = document.createElement("th");
    th.textContent = key;
    thead.appendChild(th);
  });

  tools.forEach((item) => {
    const row = document.createElement("tr");
    KEYS.forEach((key) => {
      const td = document.createElement("td");
      const pre = document.createElement("pre");
      const value = item[key];
      pre.textContent = typeof value === "object" ? JSON.stringify(value, null, 2) : value || "";
      td.appendChild(pre);
      row.appendChild(td);
    });
    tbody.appendChild(row);
    const option = document.createElement("option");
    option.textContent = `"${item.name}"${item.frameId ? ` (${item.frameId})` : ""}`;
    toolNames.appendChild(option);
  });
  updateDefaultValueForInputArgs();
  if (haveNewTools) maybeSuggest();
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

async function maybeSuggest() {
  if (!settings.suggestUserPrompt) return;
  if (!currentTools.length || userPromptText.value !== lastSuggested) return;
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

userPromptText.onkeydown = (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    promptBtn.click();
  }
};

promptBtn.onclick = async () => {
  try {
    await promptAI();
  } catch (error) {
    trace.push({ error: String(error) });
    logPrompt(`Error: ${error.message || error}`);
  }
};

async function promptAI() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const message = userPromptText.value.trim();
  if (!message) return;
  userPromptText.value = "";
  lastSuggested = "";
  logPrompt(`User prompt: "${message}"`);
  trace.push({ userPrompt: message, provider: settings.provider });
  await sendPrompt({
    settings,
    message,
    history,
    tools: currentTools,
    executeTool: (name, inputArgs, frameId) => executeTool(tab.id, name, inputArgs, frameId),
    log: logPrompt,
  });
}

resetBtn.onclick = () => {
  history = [];
  trace = [];
  userPromptText.value = "";
  lastSuggested = "";
  promptResults.textContent = "";
  maybeSuggest();
};

traceBtn.onclick = async () => {
  await navigator.clipboard.writeText(JSON.stringify(trace, null, 2));
};

executeBtn.onclick = async () => {
  toolResults.textContent = "";
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { name, frameId } = currentTools[toolNames.selectedIndex] || {};
  try {
    const inputArgs = JSON.parse(inputArgsText.value || "{}");
    const result = await executeTool(tab.id, name, inputArgs, frameId);
    toolResults.textContent = typeof result === "string" ? result : JSON.stringify(result, null, 2);
  } catch (error) {
    toolResults.textContent = `Error: ${error.message || error}`;
  }
};

async function executeTool(tabId, name, inputArgs, frameId) {
  let toolsReady;
  const toolsPromise = new Promise((resolve) => {
    toolsReady = resolve;
  });
  let targetTabId = tabId;
  let contentScriptReadyResolve;
  const contentScriptReadyPromise = new Promise((r) => {
    contentScriptReadyResolve = r;
  });
  const listener = (msg, sender) => {
    if (msg.type === "contentScriptReady" && sender.tab) {
      if (sender.tab.id === tabId || sender.tab.openerTabId === tabId) {
        targetTabId = sender.tab.id;
        contentScriptReadyResolve();
      }
    }
    if (msg.tools && sender.tab?.id === targetTabId) toolsReady();
  };
  chrome.runtime.onMessage.addListener(listener);
  try {
    try {
      const result = await chrome.tabs.sendMessage(
        tabId,
        { action: "EXECUTE_TOOL", name, inputArgs },
        { frameId: frameId || 0 }
      );
      if (result !== null && result !== undefined) return result;
    } catch (error) {
      if (!/message channel (is )?closed/.test(error.message)) throw error;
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

initGeminiLive({
  micBtn,
  openSettings: () => chrome.runtime.openOptionsPage(),
  getTools: () => currentTools,
  getSettings: async () => {
    settings = await loadSettings();
    return settings;
  },
  executeTool: async (name, inputArgs, frameId) => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return executeTool(tab.id, name, inputArgs, frameId);
  },
  logPrompt,
  addToTrace: (o) => trace.push(o),
});

function logPrompt(text) {
  promptResults.textContent += `${text}\n`;
  promptResults.scrollTop = promptResults.scrollHeight;
}

function waitForPageLoad(tabId) {
  return new Promise((resolve) => {
    let timeoutId;
    const done = () => {
      clearTimeout(timeoutId);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (updatedTabId, changeInfo) => {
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
