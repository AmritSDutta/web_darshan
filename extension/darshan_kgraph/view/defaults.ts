import { forceLayout } from "./layouts/force.ts";
import { ringsLayout } from "./layouts/rings.ts";
import { features, layouts, renderers } from "./registry.ts";
import { createSvgRenderer } from "./renderers/svg.ts";

export const DEFAULT_LAYOUT = "rings";
export const DEFAULT_RENDERER = "svg";

let done = false;

/** Registers what ships with the extension. Safe to call more than once. */
export function registerDefaults(): void {
  if (done) return;
  done = true;
  layouts.register({ id: "rings", label: "Rings", run: ringsLayout });
  layouts.register({ id: "force", label: "Force", run: forceLayout });
  renderers.register({ id: "svg", label: "SVG", create: createSvgRenderer });
  features.register({ id: "interactive", label: "Interactive", default: true, hint: "Click, focus and select topics with the mouse or keyboard." });
  features.register({ id: "statusColours", label: "Learning path colours", default: true, hint: "Colour topics by status: covered, missed prior, cover next." });
  features.register({ id: "showShortcuts", label: "Show shortcuts", default: false, hint: "Show the keyboard shortcuts of the graph." });
}
