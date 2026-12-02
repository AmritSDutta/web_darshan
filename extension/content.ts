const CHANNEL = "webmcp-inspector";
let rpcId = 0;
const pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: unknown) => void }>();

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function callPage(payload: Record<string, unknown>, timeoutMs = 8000): Promise<Record<string, unknown>> {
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

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (event.source !== window) return;
  const data = asRecord(event.data);
  if (!data || data.channel !== CHANNEL || data.direction !== "from-page") return;
  if (data.action === "TOOLS_CHANGED") {
    chrome.runtime.sendMessage({ type: "toolsChanged", url: location.href }).catch(() => {});
    return;
  }
  const id = data.id;
  if (typeof id !== "number" || !pending.has(id)) return;
  const waiter = pending.get(id)!;
  pending.delete(id);
  if (data.ok === true) waiter.resolve(data);
  else waiter.reject(new Error(typeof data.error === "string" ? data.error : "Page bridge error"));
});

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  const data = asRecord(message);
  if (!data) return;
  const { action } = data;
  if (action === "LIST_TOOLS") {
    chrome.runtime.sendMessage({ action: "INJECT_GET_FRAME_ID" }).catch(() => {});
    const fromOrigins = Array.isArray(data.fromOrigins)
      ? data.fromOrigins.filter((origin): origin is string => typeof origin === "string")
      : undefined;
    debouncedListTools(fromOrigins);
    return;
  }
  if (action === "EXECUTE_TOOL") {
    callPage(
      {
        action: "EXECUTE_TOOL",
        name: data.name,
        inputArgs: data.inputArgs,
        expectReadOnly: data.expectReadOnly === true,
      },
      20000
    )
      .then((response) => reply(response.result))
      .catch((error) => reply(JSON.stringify(errorMessage(error))));
    return true;
  }
  if (action === "GET_CROSS_DOCUMENT_SCRIPT_TOOL_RESULT") {
    callPage({ action: "GET_CROSS_DOCUMENT_SCRIPT_TOOL_RESULT" })
      .then((response) => reply(response.result))
      .catch((error) => reply(JSON.stringify(errorMessage(error))));
    return true;
  }
});

let timeout: ReturnType<typeof setTimeout> | undefined;
function debouncedListTools(fromOrigins?: string[]) {
  clearTimeout(timeout);
  timeout = setTimeout(() => listTools(fromOrigins), 120);
}

async function listTools(fromOrigins?: string[]) {
  try {
    const response = await callPage({ action: "LIST_TOOLS", fromOrigins });
    const url = typeof response.url === "string" ? response.url : location.href;
    chrome.runtime.sendMessage({ tools: response.tools, url: url || location.href }).catch(() => {});
  } catch (error) {
    chrome.runtime.sendMessage({ message: errorMessage(error), url: location.href }).catch(() => {});
  }
}

if (window === window.top) {
  chrome.runtime.sendMessage({ type: "contentScriptReady" }).catch(() => {});
}
