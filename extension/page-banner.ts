// In-page visibility banner drawn in an isolated Shadow DOM at the top of the active tab.

export const BANNER_RENEW_MS = 4000;
export const BANNER_TTL_MS = 10000;

export interface BannerColors {
  bg?: string;
  text?: string;
  edge?: string;
}

export interface BannerCommand {
  app?: string;
  show?: boolean;
  ttlMs?: number;
  text?: string;
  colors?: BannerColors;
}

/**
 * Self-contained function injected via chrome.scripting.executeScript({ func: pageBannerInPage }).
 */
export function pageBannerInPage(cmd: BannerCommand): boolean {
  const WRAP = "webmcp-darshan-banners";
  const BAR = "webmcp-darshan-banner";
  const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([0-9\s.,%]+\)|hsla?\([0-9\s.,%a-z]+\))$/i;
  const safe = (value: unknown, fallback: string): string =>
    typeof value === "string" && COLOR.test(value.trim()) ? value.trim() : fallback;
  const app = String(cmd?.app || "darshan");
  const bannerGlobal = globalThis as { __darshanBannerTimers?: Record<string, ReturnType<typeof setTimeout>> };
  const timers = (bannerGlobal.__darshanBannerTimers ??= {});
  const root = document.documentElement;
  if (!root) return false;

  const isTag = (node: Element | null | undefined, tag: string): boolean => String(node?.tagName || "").toLowerCase() === tag;
  const find = (): { wrap: HTMLElement | null; bar: HTMLElement | null } => {
    const wrap = ([...root.children] as HTMLElement[]).find((node) => isTag(node, WRAP)) ?? null;
    const bar = wrap
      ? ([...wrap.children] as HTMLElement[]).find((node) => isTag(node, BAR) && node.getAttribute("data-app") === app) ?? null
      : null;
    return { wrap, bar };
  };
  const remove = (): boolean => {
    clearTimeout(timers[app]);
    const { wrap, bar } = find();
    bar?.remove();
    if (wrap && ![...wrap.children].some((node) => isTag(node, BAR))) wrap.remove();
    return false;
  };

  if (!cmd?.show) return remove();

  let { wrap, bar } = find();
  if (!wrap) {
    wrap = document.createElement(WRAP);
    const shadow = wrap.attachShadow({ mode: "closed" });
    const css = document.createElement("style");
    css.textContent =
      ":host{all:initial;position:fixed;top:0;left:0;right:0;z-index:2147483647;pointer-events:none;display:flex;flex-direction:column}";
    shadow.append(css, document.createElement("slot"));
    root.append(wrap);
  }
  if (!bar) {
    bar = document.createElement(BAR);
    bar.setAttribute("data-app", app);
    bar.attachShadow({ mode: "open" });
    wrap.append(bar);
  }
  const bg = safe(cmd.colors?.bg, "#1f2d3d");
  const fg = safe(cmd.colors?.text, "#e6edf3");
  const edge = safe(cmd.colors?.edge, "#f2c14e");
  const css = document.createElement("style");
  css.textContent =
    ":host{all:initial;display:block}" +
    `.bar{box-sizing:border-box;width:100%;padding:4px 12px;background:${bg};color:${fg};` +
    `border-bottom:2px solid ${edge};border-left:4px solid ${edge};` +
    "font:600 12px/1.4 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;" +
    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis}";
  const line = document.createElement("div");
  line.className = "bar";
  line.setAttribute("role", "status");
  line.textContent = String(cmd.text ?? "");
  bar.shadowRoot!.replaceChildren(css, line);

  clearTimeout(timers[app]);
  timers[app] = setTimeout(remove, Number(cmd.ttlMs) > 0 ? Number(cmd.ttlMs) : 10000);
  return true;
}

export function createPageBanner({
  ext,
  app = "darshan",
  getColors,
  textFor,
  setInterval: every = globalThis.setInterval,
}: {
  ext: { scripting: typeof chrome.scripting };
  app?: string;
  getColors: () => { bg: string; text: string; edge: string };
  textFor: (url: string) => string;
  setInterval?: typeof setInterval;
}) {
  let current: { tabId: number; url?: string } | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  async function inject(tabId: number, show: boolean, url?: string): Promise<boolean> {
    try {
      const cmd: BannerCommand = { app, show, ttlMs: BANNER_TTL_MS };
      if (show) Object.assign(cmd, { text: textFor(url || ""), colors: getColors() });
      await ext.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: pageBannerInPage as unknown as () => void, args: [cmd] });
      return true;
    } catch {
      return false;
    }
  }

  function renew() {
    if (current) inject(current.tabId, true, current.url);
  }

  return {
    show(tabId: number | null | undefined, url?: string) {
      if (tabId == null) return this.hide();
      if (current && current.tabId !== tabId) inject(current.tabId, false);
      current = { tabId, url };
      if (!timer) timer = every(renew, BANNER_RENEW_MS);
      return inject(tabId, true, url);
    },
    hide() {
      const was = current;
      current = null;
      return was ? inject(was.tabId, false) : Promise.resolve(false);
    },
    refresh: renew,
    get current() {
      return current;
    },
  };
}
