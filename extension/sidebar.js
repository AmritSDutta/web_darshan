import { getFrameOrigins } from "./utils.js";
import { generateTemplateFromSchema } from "./schema.js";
import { loadSettings, saveSettings, PROVIDERS, providerReady } from "./storage.js";
import { sendPrompt, suggestPrompt } from "./providers.js";
import { initGeminiLive, updateLiveTools, stopLive } from "./gemini-live.js";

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
const crossOriginToggle = document.getElementById("crossOriginToggle");
const approvalBar = document.getElementById("approvalBar");
const approvalText = document.getElementById("approvalText");
const approveOnceBtn = document.getElementById("approveOnceBtn");
const approveAlwaysBtn = document.getElementById("approveAlwaysBtn");
const denyBtn = document.getElementById("denyBtn");

const UNKNOWN_ORIGIN = "(unknown origin)";
const APPROVAL_TIMEOUT_MS = 60000;
const SUGGEST_INTERVAL_MS = 15000;
const MAX_DISPLAYED_ARGS = 2000;

let currentTools = [];
let originByFrameId = {};
// The tab whose tools are in currentTools. Calls only ever go to this tab.
let toolsTabId = null;
// Origins the user chose to trust with "Always allow", for the current tab only.
let allowedOrigins = new Set();
let settings = await loadSettings();
let history = [];
let historyTabId = null;
let trace = [];
let lastSuggested = "";
let suggestId = 0;
let lastSuggestAt = 0;
let settleApproval = null;

for (const provider of PROVIDERS) {
  const option = document.createElement("option");
  option.value = provider.id;
  option.textContent = provider.label;
  providerSelect.appendChild(option);
}
providerSelect.value = settings.provider;
crossOriginToggle.checked = settings.includeCrossOriginTools === true;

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
  historyTabId = null;
  refreshProviderUi();
};

crossOriginToggle.onchange = async () => {
  settings.includeCrossOriginTools = crossOriginToggle.checked;
  await saveSettings({ includeCrossOriginTools: settings.includeCrossOriginTools });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) await listTools(tab.id);
};

openOptionsBtn.onclick = () => chrome.runtime.openOptionsPage();

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return;
  settings = await loadSettings();
  providerSelect.value = settings.provider;
  crossOriginToggle.checked = settings.includeCrossOriginTools === true;
  refreshProviderUi();
});

async function listTools(tabId) {
  try {
    const { byFrameId, origins } = await getFrameOrigins(tabId);
    originByFrameId = byFrameId;
    // Other origins are only asked for when the user opted in.
    const fromOrigins = settings.includeCrossOriginTools ? origins : undefined;
    await chrome.tabs.sendMessage(tabId, { action: "LIST_TOOLS", fromOrigins }, { frameId: 0 });
  } catch (error) {
    statusDiv.textContent = error.message || String(error);
    statusDiv.hidden = false;
    copyToClipboard.hidden = true;
  }
}

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) await listTools(tab.id);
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
    await listTools(tab.id);
    return;
  }
  if (!message.message && !tools) return;
  toolsTabId = tab.id;
  renderTools(tools, message.message, url || tab.url);
});

// "Always allow from this origin" lasts until the user switches tabs, however
// the switch happens. It is not tied to the next tool list arriving.
chrome.tabs.onActivated.addListener(() => {
  allowedOrigins = new Set();
});

function renderTools(tools, message, url) {
  tbody.replaceChildren();
  thead.replaceChildren();
  toolNames.replaceChildren();
  statusDiv.textContent = message || "";
  statusDiv.hidden = !message;

  // Bridge data is page-controlled, so it is reduced to known shapes here.
  const list = (Array.isArray(tools) ? tools : [])
    .filter((item) => item && typeof item.name === "string")
    .map((item) => {
      const frameId = Number.isInteger(item.frameId) && item.frameId > 0 ? item.frameId : 0;
      return {
        name: item.name,
        description: typeof item.description === "string" ? item.description : "",
        inputSchema: item.inputSchema || { type: "object", properties: {} },
        annotations: item.annotations || {},
        frameId,
        // Labelled with where the call will really go.
        origin: originByFrameId[frameId] || UNKNOWN_ORIGIN,
      };
    });

  const haveNewTools = JSON.stringify(currentTools) !== JSON.stringify(list);
  currentTools = list;
  if (haveNewTools) updateLiveTools();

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
      const pre = document.createElement("pre");
      const value = key === "annotations" ? describeAnnotations(item.annotations) : item[key];
      pre.textContent = typeof value === "object" ? JSON.stringify(value, null, 2) : value || "";
      td.appendChild(pre);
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

function describeAnnotations(annotations) {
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

async function maybeSuggest() {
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
  const text = userPromptText.value.trim();
  if (!text) return;
  userPromptText.value = "";
  lastSuggested = "";
  // History belongs to one tab: results from one origin must not travel
  // into prompts about another.
  if (historyTabId !== tab.id) {
    history = [];
    historyTabId = tab.id;
  }
  logPrompt(`User prompt: "${text}"`);
  trace.push({ userPrompt: text, provider: settings.provider });
  await sendPrompt({
    settings,
    message: text,
    history,
    tools: currentTools,
    executeTool: (name, inputArgs, frameId) => guardedExecute(tab, name, inputArgs, frameId),
    log: logPrompt,
  });
}

resetBtn.onclick = () => {
  history = [];
  historyTabId = null;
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
    assertToolsMatchTab(tab);
    const result = await executeTool(tab.id, name, inputArgs, frameId);
    toolResults.textContent = typeof result === "string" ? result : JSON.stringify(result, null, 2);
  } catch (error) {
    toolResults.textContent = `Error: ${error.message || error}`;
  }
};

// Everything the model asks for goes through here, for text and voice alike.
// The manual Execute button does not: the user already chose the tool and arguments.
async function guardedExecute(tab, name, inputArgs, frameId) {
  assertToolsMatchTab(tab);
  const tool = findTool(name, frameId);
  if (!tool) throw new Error(`Tool "${name}" is not in the tool list for this tab.`);
  const readOnly =
    tool.annotations?.readOnlyHint === true && tool.annotations?.consequentialHint !== true;
  if (settings.confirmToolCalls && !readOnly && !allowedOrigins.has(tool.origin)) {
    const choice = await requestApproval(tool, inputArgs);
    // "Always" is per origin, so it cannot apply when the origin is unknown.
    if (choice === "always" && tool.origin !== UNKNOWN_ORIGIN) allowedOrigins.add(tool.origin);
    if (choice === "once" || choice === "always") {
      logPrompt(`User allowed tool "${name}".`);
    } else {
      throw new Error("The user declined this tool call.");
    }
  }
  return executeTool(tab.id, name, inputArgs, frameId);
}

function assertToolsMatchTab(tab) {
  if (tab.id !== toolsTabId) {
    throw new Error("The tool list belongs to another tab. Wait for it to refresh, then retry.");
  }
}

function findTool(name, frameId) {
  return currentTools.find((tool) => tool.name === name && tool.frameId === (frameId || 0));
}

function requestApproval(tool, inputArgs) {
  return new Promise((resolve) => {
    approvalText.textContent = [
      "The model wants to run a tool that can change the page.",
      `Tool: ${tool.name}`,
      `From: ${tool.origin}`,
      `Arguments: ${displayArgs(inputArgs)}`,
    ].join("\n");
    approvalBar.classList.remove("is-hidden");
    approveAlwaysBtn.disabled = tool.origin === UNKNOWN_ORIGIN;
    const settle = (choice) => {
      clearTimeout(timer);
      approvalBar.classList.add("is-hidden");
      approveAlwaysBtn.disabled = false;
      settleApproval = null;
      resolve(choice);
    };
    const timer = setTimeout(() => settle("timeout"), APPROVAL_TIMEOUT_MS);
    settleApproval = settle;
  });
}

function displayArgs(inputArgs) {
  let text;
  try {
    text = JSON.stringify(inputArgs, null, 2) ?? String(inputArgs);
  } catch {
    text = String(inputArgs);
  }
  return text.length > MAX_DISPLAYED_ARGS ? `${text.slice(0, MAX_DISPLAYED_ARGS)}…` : text;
}

approveOnceBtn.onclick = () => settleApproval?.("once");
approveAlwaysBtn.onclick = () => settleApproval?.("always");
denyBtn.onclick = () => settleApproval?.("deny");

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
    return guardedExecute(tab, name, inputArgs, frameId);
  },
  logPrompt,
  addToTrace: (o) => trace.push(o),
});

// Without this, closing the panel would leave the offscreen document holding
// the microphone open.
window.addEventListener("pagehide", stopLive);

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
