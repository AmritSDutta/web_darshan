import { registerThisPage } from "./darshan_kgraph/page-root.ts";
// Applies the extension's user-selected theme and listens for live changes
async function initTheme(): Promise<void> {
  try {
    const { theme } = await chrome.storage.local.get({ theme: "aurora" });
    const t = (theme as string) || "aurora";
    document.documentElement.setAttribute("data-theme", t);
    document.body.setAttribute("data-theme", t);
  } catch {
    document.documentElement.setAttribute("data-theme", "aurora");
    document.body.setAttribute("data-theme", "aurora");
  }
}

if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes.theme) {
      const t = (changes.theme.newValue as string) || "aurora";
      document.documentElement.setAttribute("data-theme", t);
      document.body.setAttribute("data-theme", t);
    }
  });
}

void initTheme();

// Privacy and terms pages are extension pages: they never count as the page the user is on.
if (typeof chrome !== "undefined" && typeof chrome.tabs !== "undefined") registerThisPage();
