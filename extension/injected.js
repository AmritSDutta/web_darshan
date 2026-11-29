(() => {
  if (window.__webmcpInspectorInjected) return;
  window.__webmcpInspectorInjected = true;

  const CHANNEL = "webmcp-inspector";

  function reply(id, payload) {
    window.postMessage({ channel: CHANNEL, direction: "from-page", id, ...payload }, "*");
  }

  async function getModelContext() {
    return document.modelContext || navigator.modelContext || window.modelContext || null;
  }

  async function serializeTools(fromOrigins) {
    const mc = await getModelContext();
    if (!mc || typeof mc.getTools !== "function") {
      throw new Error(
        'No WebMCP runtime on this page. Enable Chrome flag "WebMCP for testing" or open a page that registers document.modelContext tools.'
      );
    }
    const listed = await mc.getTools(fromOrigins ? { fromOrigins } : undefined);
    const tools = [];
    for (const tool of listed || []) {
      const sameWindow = !tool.window || tool.window === window;
      let frameId = 0;
      if (!sameWindow) frameId = await requestFrameId(tool.window);
      // Only an explicit `true` counts, so a missing or malformed annotation
      // never makes a tool look safer than it is.
      const source = tool.annotations || {};
      const annotation = (key) => source[key] === true;
      tools.push({
        name: tool.name,
        description: tool.description || "",
        inputSchema: tool.inputSchema || { type: "object", properties: {} },
        annotations: {
          readOnlyHint: annotation("readOnlyHint"),
          consequentialHint: annotation("consequentialHint"),
          untrustedContentHint: annotation("untrustedContentHint"),
        },
        frameId,
      });
    }
    return tools;
  }

  function requestFrameId(targetWindow) {
    return new Promise((resolve) => {
      let timeoutId;
      const listener = ({ source, data }) => {
        if (source === targetWindow && data?.action === "GET_FRAME_ID_RESPONSE") {
          window.removeEventListener("message", listener);
          clearTimeout(timeoutId);
          resolve(data.frameId);
        }
      };
      window.addEventListener("message", listener);
      timeoutId = setTimeout(() => {
        window.removeEventListener("message", listener);
        resolve(null);
      }, 2000);
      targetWindow.postMessage({ action: "GET_FRAME_ID" }, "*");
    });
  }

  async function executeNamedTool(name, inputArgs, expectReadOnly = false) {
    const mc = await getModelContext();
    if (!mc) throw new Error("document.modelContext is not available");
    const tools = await mc.getTools();
    const tool = (tools || []).find((t) => t.name === name && (!t.window || t.window === window));
    if (!tool) throw new Error(`Tool "${name}" was not found in this frame`);

    const real = tool.annotations || {};
    const readOnlyHere = real.readOnlyHint === true && real.consequentialHint !== true;
    if (expectReadOnly && !readOnlyHere) {
      throw new Error(`Tool "${name}" can change its page, so it needs approval.`);
    }

    let targetFrame;
    let loadPromise;
    const formTarget = document.querySelector(`form[toolname="${CSS.escape(name)}"]`)?.target;
    if (formTarget) targetFrame = document.querySelector(`[name="${CSS.escape(formTarget)}"]`);
    if (targetFrame) {
      loadPromise = new Promise((resolve) => {
        targetFrame.addEventListener("load", resolve, { once: true });
      });
    }
    let result = await mc.executeTool(tool, inputArgs);
    if (result == null && targetFrame) {
      await loadPromise;
      result = targetFrame.contentWindow?.document.querySelector(
        'script[type="application/ld+json"]'
      )?.textContent;
    }
    return result;
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL || data.direction !== "to-page") return;
    const { id, action } = data;
    try {
      if (action === "PING") {
        const mc = await getModelContext();
        reply(id, { ok: true, hasModelContext: !!mc });
        return;
      }
      if (action === "LIST_TOOLS") {
        const tools = await serializeTools(data.fromOrigins);
        reply(id, { ok: true, tools, url: location.href });
        return;
      }
      if (action === "EXECUTE_TOOL") {
        const result = await executeNamedTool(data.name, data.inputArgs, Boolean(data.expectReadOnly));
        reply(id, { ok: true, result });
        return;
      }
      if (action === "GET_CROSS_DOCUMENT_SCRIPT_TOOL_RESULT") {
        const result = document.querySelector('script[type="application/ld+json"]')?.textContent;
        reply(id, { ok: true, result });
      }
    } catch (error) {
      reply(id, { ok: false, error: error.message || String(error) });
    }
  });

  function emitToolChange() {
    window.postMessage({ channel: CHANNEL, direction: "from-page", action: "TOOLS_CHANGED" }, "*");
  }

  const bindChanges = async () => {
    const mc = await getModelContext();
    if (!mc) return;
    try {
      mc.ontoolchange = emitToolChange;
    } catch {
      /* older runtimes */
    }
    try {
      mc.addEventListener?.("toolchange", emitToolChange);
    } catch {
      /* ignore */
    }
  };
  bindChanges();
  document.addEventListener("DOMContentLoaded", bindChanges);
})();
