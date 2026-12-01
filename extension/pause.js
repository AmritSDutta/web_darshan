// Per-tab pause/resume state, header toggle button, and paused notice bar.

export const pauseKey = (app) => `${app}PausedTabs`;
const cleanIds = (value) => (Array.isArray(value) ? value.filter((id) => Number.isInteger(id) && id >= 0) : []);

export function createPauseStore({ area, app = "darshan", changes }) {
  const key = pauseKey(app);
  let paused = new Set();
  const listeners = new Set();

  async function load() {
    paused = new Set(cleanIds((await area.get([key]))?.[key]));
    return paused;
  }

  async function write() {
    await area.set({ [key]: [...paused] });
  }

  changes?.addListener((delta, areaName) => {
    if (areaName && areaName !== "session") return;
    if (!delta || !(key in delta)) return;
    paused = new Set(cleanIds(delta[key]?.newValue));
    for (const fn of listeners) fn(new Set(paused));
  });

  return {
    key,
    load,
    isPaused: (tabId) => tabId != null && paused.has(tabId),
    async setPaused(tabId, on) {
      if (!Number.isInteger(tabId)) return false;
      if (on) paused.add(tabId);
      else paused.delete(tabId);
      await write();
      return Boolean(on);
    },
    async forget(tabId) {
      if (!paused.delete(tabId)) return;
      await write();
    },
    onChanged(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export function mountPauseButton({ button, appName, onToggle }) {
  let paused = false;
  const render = () => {
    button.textContent = paused ? "▶" : "⏸";
    const label = paused ? `Resume: let ${appName} see this tab` : `Pause: stop ${appName} seeing this tab`;
    button.setAttribute("aria-pressed", String(paused));
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  };
  button.addEventListener("click", () => {
    if (button.disabled) return;
    onToggle?.(!paused);
  });
  render();
  return {
    set(next) {
      paused = Boolean(next);
      render();
    },
    setEnabled(on) {
      button.disabled = !on;
    },
  };
}

export function renderPausedNotice({ node, appName, paused, onClearChat }) {
  if (!node) return;
  if (!paused) {
    node.hidden = true;
    node.replaceChildren();
    return;
  }
  const doc = node.ownerDocument || globalThis.document;
  const text = doc.createElement("span");
  text.textContent = `⏸ Paused: ${appName} can't see this tab. Earlier messages may still contain page content.`;
  const clear = doc.createElement("button");
  clear.type = "button";
  clear.className = "link-button";
  clear.textContent = "Clear chat";
  clear.addEventListener("click", () => onClearChat?.());
  node.replaceChildren(text, clear);
  node.hidden = false;
}
