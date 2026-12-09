// The copy button under an assistant reply: copies the reply's text (as the model wrote it, Markdown included)
// to the clipboard on click. Uses the async Clipboard API, which needs a user gesture but no permission.

const LABEL = "Copy reply";
const RESET_MS = 1500;

export function createCopyButton(
  doc: Document,
  text: string,
  writeText: (text: string) => Promise<void> = (t) => navigator.clipboard.writeText(t),
): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "msg-copy-btn";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (glyph: string, label: string, state: "" | "is-copied" | "is-failed") => {
    button.textContent = glyph;
    button.title = label;
    button.setAttribute("aria-label", label);
    button.classList.remove("is-copied", "is-failed");
    if (state) button.classList.add(state);
  };
  show("⧉", LABEL, "");
  button.addEventListener("click", async () => {
    clearTimeout(timer);
    try {
      await writeText(text);
      show("✓", "Copied", "is-copied");
    } catch {
      show("!", "Copy failed", "is-failed");
    }
    timer = setTimeout(() => show("⧉", LABEL, ""), RESET_MS);
  });
  return button;
}
