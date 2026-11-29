const CHANNEL = "webmcp-inspector";
let rpcId = 0;
const pending = new Map();

function injectBridge() {
  if (document.documentElement?.dataset.webmcpBridge === "1") return;
  if (document.documentElement) document.documentElement.dataset.webmcpBridge = "1";
  const script = document.createElement("script");
  script.src = chrome.runtime.getURL("injected.js");
  script.type = "text/javascript";
  script.addEventListener("load", () => script.remove());
  (document.documentElement || document.head || document.body).appendChild(script);
}

injectBridge();
document.addEventListener("DOMContentLoaded", injectBridge);

function callPage(payload, timeoutMs = 8000) {
  injectBridge();
  return new Promise((resolve, reject) => {
    const id = ++rpcId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Timed out talking to the page WebMCP runtime"));
    }, timeoutMs);
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    window.postMessage({ channel: CHANNEL, direction: "to-page", id, ...payload }, "*");
  });
}

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.channel !== CHANNEL || data.direction !== "from-page") return;
  if (data.action === "TOOLS_CHANGED") {
    chrome.runtime.sendMessage({ type: "toolsChanged", url: location.href }).catch(() => {});
    return;
  }
  if (data.id && pending.has(data.id)) {
    const waiter = pending.get(data.id);
    pending.delete(data.id);
    if (data.ok) waiter.resolve(data);
    else waiter.reject(new Error(data.error || "Page bridge error"));
  }
});

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  const { action, name, inputArgs, fromOrigins } = message;
  if (action === "LIST_TOOLS") {
    chrome.runtime.sendMessage({ action: "INJECT_GET_FRAME_ID" }).catch(() => {});
    debouncedListTools(fromOrigins);
    return;
  }
  if (action === "EXECUTE_TOOL") {
    callPage({ action: "EXECUTE_TOOL", name, inputArgs }, 20000)
      .then(({ result }) => reply(result))
      .catch((error) => reply(JSON.stringify(error.message)));
    return true;
  }
  if (action === "GET_CROSS_DOCUMENT_SCRIPT_TOOL_RESULT") {
    callPage({ action: "GET_CROSS_DOCUMENT_SCRIPT_TOOL_RESULT" })
      .then(({ result }) => reply(result))
      .catch((error) => reply(JSON.stringify(error.message)));
    return true;
  }
});

let timeout;
function debouncedListTools(fromOrigins) {
  clearTimeout(timeout);
  timeout = setTimeout(() => listTools(fromOrigins), 120);
}

async function listTools(fromOrigins) {
  try {
    const { tools, url } = await callPage({ action: "LIST_TOOLS", fromOrigins });
    chrome.runtime.sendMessage({ tools, url: url || location.href }).catch(() => {});
  } catch (error) {
    chrome.runtime.sendMessage({ message: error.message, url: location.href }).catch(() => {});
  }
}

if (window === window.top) {
  chrome.runtime.sendMessage({ type: "contentScriptReady" }).catch(() => {});
}
