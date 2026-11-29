(() => {
  if (document.modelContext) return;

  const tools = new Map();
  const listeners = new Set();

  function emitChange() {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* ignore */
      }
    }
    if (typeof modelContext.ontoolchange === "function") {
      try {
        modelContext.ontoolchange();
      } catch {
        /* ignore */
      }
    }
    document.dispatchEvent(new CustomEvent("webmcp-tools-changed"));
  }

  const modelContext = {
    ontoolchange: null,
    registerTool(tool) {
      if (!tool || !tool.name) throw new Error("Tool requires a name");
      tools.set(tool.name, {
        name: tool.name,
        description: tool.description || "",
        inputSchema: tool.inputSchema || { type: "object", properties: {} },
        annotations: tool.annotations || {},
        execute: tool.execute,
        window,
      });
      emitChange();
      return tool.name;
    },
    unregisterTool(name) {
      tools.delete(name);
      emitChange();
    },
    async getTools() {
      return [...tools.values()].map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
        window: tool.window,
      }));
    },
    async executeTool(toolOrName, inputArgs = {}) {
      const name = typeof toolOrName === "string" ? toolOrName : toolOrName?.name;
      const tool = tools.get(name);
      if (!tool) throw new Error(`Unknown tool: ${name}`);
      if (typeof tool.execute !== "function") throw new Error(`Tool "${name}" has no execute()`);
      return tool.execute(inputArgs || {});
    },
    addEventListener(type, listener) {
      if (type === "toolchange") listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === "toolchange") listeners.delete(listener);
    },
  };

  Object.defineProperty(document, "modelContext", {
    configurable: true,
    get() {
      return modelContext;
    },
  });
  window.modelContext = modelContext;
  if (!navigator.modelContext) navigator.modelContext = modelContext;
})();
