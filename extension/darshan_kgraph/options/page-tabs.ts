// Top-level tabs of the options page. Every element with data-page-tab="Label" is a panel; a button
// for it is added to #pageTabs. With a single panel the bar stays hidden, so the page looks as before.

/** Index of the tab a key moves to, or null when the key does nothing. */
export function nextTabIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

export function tabSlug(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function initPageTabs(doc: Document): void {
  const bar = doc.getElementById("pageTabs");
  const panels = [...doc.querySelectorAll<HTMLElement>("[data-page-tab]")];
  if (!bar || panels.length === 0) return;

  const buttons = panels.map((panel, i) => {
    const label = panel.dataset.pageTab ?? `Tab ${i + 1}`;
    const slug = tabSlug(label);
    panel.id ||= `page-${slug}`;
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "page-tab";
    button.id = `pagetab-${slug}`;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", panel.id);
    button.textContent = label;
    panel.setAttribute("aria-labelledby", button.id);
    bar.appendChild(button);
    return button;
  });
  bar.hidden = panels.length < 2;

  const show = (index: number, focus = false, remember = true) => {
    buttons.forEach((button, i) => {
      const on = i === index;
      button.setAttribute("aria-selected", String(on));
      button.tabIndex = on ? 0 : -1;
      panels[i]!.hidden = !on;
    });
    // Lets CSS size the page per tab (the Graph tab uses the full width).
    doc.body.dataset.activeTab = tabSlug(panels[index]!.dataset.pageTab ?? "");
    if (focus) buttons[index]?.focus();
    if (remember && panels.length > 1) {
      try {
        history.replaceState(null, "", `#${tabSlug(panels[index]!.dataset.pageTab ?? "")}`);
      } catch {
        /* the page still works without a deep link */
      }
    }
  };

  buttons.forEach((button, i) => button.addEventListener("click", () => show(i)));
  bar.addEventListener("keydown", (event) => {
    const current = buttons.findIndex((b) => b.getAttribute("aria-selected") === "true");
    const next = nextTabIndex((event as KeyboardEvent).key, current, buttons.length);
    if (next === null) return;
    event.preventDefault();
    show(next, true);
  });

  const wanted = panels.findIndex((p) => tabSlug(p.dataset.pageTab ?? "") === doc.location.hash.slice(1));
  show(wanted >= 0 ? wanted : 0, false, false);
}
