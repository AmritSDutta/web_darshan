// Applies the extension's user-selected theme and listens for live changes
async function initTheme() {
  try {
    const { theme } = await chrome.storage.local.get({ theme: "aurora" });
    const t = theme || "aurora";
    document.documentElement.setAttribute("data-theme", t);
    document.body.setAttribute("data-theme", t);
  } catch {
    document.documentElement.setAttribute("data-theme", "aurora");
    document.body.setAttribute("data-theme", "aurora");
  }
}

if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.theme) {
      const t = changes.theme.newValue || "aurora";
      document.documentElement.setAttribute("data-theme", t);
      document.body.setAttribute("data-theme", t);
    }
  });
}

initTheme();
