(() => {
  interface WebMcpToolLike {
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
    annotations?: Record<string, unknown>;
    window?: Window | null;
  }
  interface ModelContextLike {
    getTools: (opts?: { fromOrigins?: string[] }) => Promise<WebMcpToolLike[]>;
    executeTool: (tool: WebMcpToolLike, args: Record<string, unknown>) => Promise<unknown>;
    ontoolchange?: (() => void) | null;
    addEventListener?: (type: string, cb: () => void) => void;
  }

  const injectedWindow = window as Window & { __webmcpInspectorInjected?: boolean };
  if (injectedWindow.__webmcpInspectorInjected) return;
  injectedWindow.__webmcpInspectorInjected = true;

  const CHANNEL = "webmcp-inspector";

  const asRecord = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

  function reply(id: unknown, payload: Record<string, unknown>) {
    window.postMessage({ channel: CHANNEL, direction: "from-page", id, ...payload }, "*");
  }

  async function getModelContext(): Promise<ModelContextLike | null> {
    const doc = document as Document & { modelContext?: ModelContextLike };
    if (doc.modelContext) return doc.modelContext;
    if (typeof navigator !== "undefined") {
      const nav = navigator as Navigator & { modelContext?: ModelContextLike };
      if (nav.modelContext) return nav.modelContext;
    }
    const win = window as Window & { modelContext?: ModelContextLike };
    return win.modelContext || null;
  }

  async function serializeTools(fromOrigins?: string[]): Promise<Array<Record<string, unknown>>> {
    const mc = await getModelContext();
    if (!mc || typeof mc.getTools !== "function") {
      throw new Error(
        'No WebMCP runtime on this page. Enable Chrome flag "WebMCP for testing" or open a page that registers document.modelContext tools.'
      );
    }
    const listed = await mc.getTools(fromOrigins ? { fromOrigins } : undefined);
    const tools: Array<Record<string, unknown>> = [];
    for (const tool of listed || []) {
      const sameWindow = !tool.window || tool.window === window;
      let frameId: number | null = 0;
      if (!sameWindow) frameId = await requestFrameId(tool.window as Window);
      // Only an explicit `true` counts, so a missing or malformed annotation
      // never makes a tool look safer than it is.
      const source = tool.annotations || {};
      const annotation = (key: string) => source[key] === true;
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

  function requestFrameId(targetWindow: Window): Promise<number | null> {
    return new Promise((resolve) => {
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const listener = (event: MessageEvent<unknown>) => {
        if (event.source !== targetWindow) return;
        const data = asRecord(event.data);
        if (data?.action !== "GET_FRAME_ID_RESPONSE") return;
        window.removeEventListener("message", listener);
        clearTimeout(timeoutId);
        resolve(typeof data.frameId === "number" ? data.frameId : null);
      };
      window.addEventListener("message", listener);
      timeoutId = setTimeout(() => {
        window.removeEventListener("message", listener);
        resolve(null);
      }, 2000);
      targetWindow.postMessage({ action: "GET_FRAME_ID" }, "*");
    });
  }

  async function executeNamedTool(name: string, inputArgs: Record<string, unknown>, expectReadOnly = false): Promise<unknown> {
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

    let targetFrame: HTMLIFrameElement | null = null;
    let loadPromise: Promise<void> | null = null;
    const formTarget = (document.querySelector(`form[toolname="${CSS.escape(name)}"]`) as HTMLFormElement | null)?.target;
    if (formTarget) targetFrame = document.querySelector(`[name="${CSS.escape(formTarget)}"]`) as HTMLIFrameElement | null;
    if (targetFrame) {
      const frame = targetFrame;
      loadPromise = new Promise<void>((resolve) => {
        frame.addEventListener("load", () => resolve(), { once: true });
      });
    }
    let result = await mc.executeTool(tool, inputArgs);
    if (result == null && targetFrame) {
      await loadPromise;
      result = targetFrame.contentWindow?.document.querySelector('script[type="application/ld+json"]')?.textContent;
    }
    return result;
  }

  window.addEventListener("message", async (event: MessageEvent<unknown>) => {
    if (event.source !== window) return;
    const data = asRecord(event.data);
    if (!data || data.channel !== CHANNEL || data.direction !== "to-page") return;
    const { id, action } = data;
    try {
      if (action === "PING") {
        const mc = await getModelContext();
        reply(id, { ok: true, hasModelContext: !!mc });
        return;
      }
      if (action === "LIST_TOOLS") {
        const fromOrigins = Array.isArray(data.fromOrigins)
          ? data.fromOrigins.filter((origin): origin is string => typeof origin === "string")
          : undefined;
        const tools = await serializeTools(fromOrigins);
        reply(id, { ok: true, tools, url: location.href });
        return;
      }
      if (action === "EXECUTE_TOOL") {
        if (typeof data.name !== "string") throw new Error("A tool name is required.");
        const inputArgs = asRecord(data.inputArgs) ?? {};
        const result = await executeNamedTool(data.name, inputArgs, data.expectReadOnly === true);
        reply(id, { ok: true, result });
        return;
      }
      if (action === "GET_CROSS_DOCUMENT_SCRIPT_TOOL_RESULT") {
        const result = document.querySelector('script[type="application/ld+json"]')?.textContent;
        reply(id, { ok: true, result });
      }
    } catch (error) {
      const details = asRecord(error);
      const message = error instanceof Error
        ? error.message
        : typeof details?.message === "string"
          ? details.message
          : String(error);
      reply(id, { ok: false, error: message });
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
