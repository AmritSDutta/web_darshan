const tools = [
  {
    name: "get_page_info",
    description: "Return the playground title, current time, and a short status summary.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    execute() {
      return {
        title: document.title,
        href: location.href,
        now: new Date().toISOString(),
        notes: notes.value.trim() || "(empty)",
        counter: Number(counterEl.textContent),
      };
    },
  },
  {
    name: "list_notes",
    description: "Read the current notes textarea.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    execute() {
      return { notes: notes.value };
    },
  },
  {
    name: "append_note",
    description: "Append a line to the notes field.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "Line to append" } },
      required: ["text"],
    },
    execute({ text }) {
      const line = String(text || "").trim();
      notes.value = notes.value ? `${notes.value}\n${line}` : line;
      notes.dispatchEvent(new Event("input"));
      return { notes: notes.value };
    },
  },
  {
    name: "set_theme",
    description: "Switch the playground theme.",
    inputSchema: {
      type: "object",
      properties: {
        theme: { type: "string", enum: ["light", "dark", "ocean", "haunted"] },
      },
      required: ["theme"],
    },
    execute({ theme }) {
      document.body.dataset.theme = theme;
      localStorage.setItem("playground-theme", theme);
      return { theme };
    },
  },
  {
    name: "increment_counter",
    description: "Add an integer to the on-page counter.",
    inputSchema: {
      type: "object",
      properties: { by: { type: "integer", default: 1 } },
    },
    execute({ by = 1 }) {
      const next = Number(counterEl.textContent) + Number(by || 1);
      counterEl.textContent = String(next);
      return { counter: next };
    },
  },
  {
    name: "search_catalog",
    description: "Search the demo catalog by keyword.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
    execute({ query }) {
      const q = String(query || "").toLowerCase();
      const items = CATALOG.filter(
        (item) => item.name.toLowerCase().includes(q) || item.tags.join(" ").includes(q)
      );
      renderCatalog(q ? items : CATALOG);
      return { query, matches: items };
    },
  },
];

const CATALOG = [
  { name: "Northwind jacket", tags: ["apparel", "outdoor"], price: 129 },
  { name: "Harbor mug", tags: ["home", "ceramic"], price: 18 },
  { name: "Atlas notebook", tags: ["stationery"], price: 12 },
  { name: "Lumen lamp", tags: ["home", "light"], price: 64 },
  { name: "Cascade bottle", tags: ["outdoor"], price: 28 },
];

const notes = document.getElementById("notes");
const counterEl = document.getElementById("counter");
const catalogEl = document.getElementById("catalog");
const toolListEl = document.getElementById("toolList");
const logEl = document.getElementById("activityLog");

function log(text) {
  const line = document.createElement("div");
  line.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
  logEl.prepend(line);
}

function renderCatalog(items) {
  catalogEl.innerHTML = "";
  for (const item of items) {
    const card = document.createElement("article");
    card.className = "card";
    card.innerHTML = `<h3>${item.name}</h3><p>$${item.price}</p><p class="tags">${item.tags.join(" · ")}</p>`;
    catalogEl.appendChild(card);
  }
}

function renderToolList() {
  toolListEl.innerHTML = "";
  for (const tool of tools) {
    const li = document.createElement("li");
    li.innerHTML = `<strong>${tool.name}</strong><span>${tool.description}</span>`;
    toolListEl.appendChild(li);
  }
}

for (const tool of tools) {
  const original = tool.execute;
  tool.execute = async (args) => {
    log(`tool ${tool.name}(${JSON.stringify(args || {})})`);
    return original(args);
  };
  document.modelContext.registerTool(tool);
}

notes.value = "Ship demo notes:\n- inspect tools in the extension side panel\n- run tools via text prompt";
document.body.dataset.theme = localStorage.getItem("playground-theme") || "light";
renderCatalog(CATALOG);
renderToolList();

document.getElementById("manualInc").onclick = () => {
  document.modelContext.executeTool("increment_counter", { by: 1 });
};
document.getElementById("manualSearch").onclick = () => {
  const query = document.getElementById("catalogQuery").value;
  document.modelContext.executeTool("search_catalog", { query });
};
