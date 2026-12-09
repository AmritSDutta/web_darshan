// The model settings Save button opens only after a successful Test Connection. Any edit of the form, and a
// finished save, close it again, so what is saved is always what was last tested.
import type { ExtensionSettings } from "./types.ts";

export const SAVE_LOCKED_HINT = "Run Test Connection first; a successful test enables Save.";

export interface SaveGate {
  /** After a successful test. */
  open(): void;
  /** After an edit, and after a save. */
  close(): void;
  isOpen(): boolean;
}

export function createSaveGate(button: HTMLButtonElement): SaveGate {
  let open = false;
  const paint = () => {
    button.disabled = !open;
    button.title = open ? "Save the tested settings" : SAVE_LOCKED_HINT;
  };
  paint();
  return {
    open() {
      open = true;
      paint();
    },
    close() {
      open = false;
      paint();
    },
    isOpen: () => open,
  };
}

/**
 * A tab whose provider is switched off has nothing to test; its test counts as passed so the choice can be
 * saved. Tabs: 0 Language model, 1 Web search, 2 Decision model. Returns the message to show, or null.
 */
export function nothingToTest(settings: Pick<ExtensionSettings, "webSearchEnabled" | "webSearchProvider" | "decisionProvider">, tab: number): string | null {
  if (tab === 1 && (!settings.webSearchEnabled || settings.webSearchProvider === "none")) return "Web search is off, so there is nothing to test.";
  if (tab === 2 && settings.decisionProvider === "none") return "No decision model is selected, so there is nothing to test.";
  return null;
}
