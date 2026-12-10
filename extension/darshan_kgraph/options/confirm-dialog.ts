// The options page's confirmation box: a themed, centred modal <dialog> instead of the browser's window.confirm.
// Same questions, same answers: true for the confirm button, false for Cancel, Escape or a click outside the box.

export interface ConfirmOptions {
  title: string;
  /** Plain text. Blank lines start a new paragraph. Never read as HTML. */
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** A deletion: the confirm button is red and Cancel has the focus, so Enter cannot delete by accident. */
  danger?: boolean;
}

export function confirmDialog(options: ConfirmOptions, doc: Document = document): Promise<boolean> {
  const dialog = doc.createElement("dialog");
  // A browser without <dialog> keeps the old behaviour.
  if (typeof dialog.showModal !== "function") return Promise.resolve(doc.defaultView?.confirm(options.message) ?? false);

  const { title, message, confirmLabel = "Continue", cancelLabel = "Cancel", danger = false } = options;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  dialog.className = "kg-confirm";
  dialog.setAttribute("aria-labelledby", "kgConfirmTitle");
  const body = el("div", "kg-confirm-body");
  const heading = el("h3", "kg-confirm-title", title);
  heading.id = "kgConfirmTitle";
  body.append(heading);
  for (const paragraph of message.split(/\n{2,}/)) if (paragraph.trim()) body.append(el("p", "kg-confirm-text", paragraph.trim()));

  const cancelBtn = el("button", "secondary", cancelLabel);
  cancelBtn.type = "button";
  const confirmBtn = el("button", danger ? "kg-confirm-danger" : undefined, confirmLabel);
  confirmBtn.type = "button";
  const actions = el("div", "kg-confirm-actions");
  actions.append(cancelBtn, confirmBtn);
  body.append(actions);
  dialog.append(body);

  return new Promise<boolean>((resolve) => {
    cancelBtn.addEventListener("click", () => dialog.close("cancel"));
    confirmBtn.addEventListener("click", () => dialog.close("ok"));
    // The box fills the dialog, so a click that lands on the dialog itself is a click on the backdrop.
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close("cancel");
    });
    // Escape closes the dialog with no return value, which counts as Cancel.
    dialog.addEventListener("close", () => {
      const ok = dialog.returnValue === "ok";
      dialog.remove();
      resolve(ok);
    });
    doc.body.append(dialog);
    dialog.showModal();
    (danger ? cancelBtn : confirmBtn).focus();
  });
}
