// Per-tab pause/resume state, header toggle button, and paused notice bar.

export const pauseKey = (app: string): string => `${app}PausedTabs`;
const cleanIds = (value: unknown): number[] => (Array.isArray(value) ? value.filter((id): id is number => Number.isInteger(id) && (id as number) >= 0) : []);

export interface PauseArea {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface PauseChanges {
  addListener(listener: (changes: Record<string, { newValue?: unknown }>, areaName?: string) => void): void;
}

export interface PauseStore {
  key: string;
  load(): Promise<Set<number>>;
  isPaused(tabId: number | null | undefined): boolean;
  setPaused(tabId: number, on: boolean): Promise<boolean>;
  forget(tabId: number): Promise<void>;
  onChanged(fn: (paused: Set<number>) => void): () => boolean;
}

export interface PauseButton {
  set(next: boolean): void;
  setEnabled(on: boolean): void;
}

export function createPauseStore({
  area,
  app = "darshan",
  changes,
}: {
  area: PauseArea;
  app?: string;
  changes?: PauseChanges;
}): PauseStore {
  const key = pauseKey(app);
  let paused = new Set<number>();
  const listeners = new Set<(next: Set<number>) => void>();

  async function load(): Promise<Set<number>> {
    paused = new Set(cleanIds((await area.get([key]))?.[key]));
    return paused;
  }

  async function write(): Promise<void> {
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

export function mountPauseButton({
  button,
  appName,
  onToggle,
}: {
  button: HTMLButtonElement;
  appName: string;
  onToggle?: (next: boolean) => void;
}): PauseButton {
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

export function renderPausedNotice({
  node,
  appName,
  paused,
  onClearChat,
}: {
  node: HTMLElement | null;
  appName: string;
  paused: boolean;
  onClearChat?: () => void;
}): void {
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
