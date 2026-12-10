import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { THEMES } from "../extension/storage.ts";

console.log("Running theme tests...\n");

const css = readFileSync("extension/styles.css", "utf8");
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const block = css.match(/\[data-theme="haunted"\]\s*\{([^}]*)\}/)[1];
const v = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

// 1. Same id and name, new Kiro purple palette.
{
  const entry = THEMES.find((t) => t.id === "haunted");
  assert.ok(entry, "the haunted id is kept, so saved choices keep working");
  assert.equal(entry.label, "👻 Haunted", "the name is unchanged; the icon is the ghost (U+1F47B)");
  assert.equal(entry.label.codePointAt(0), 0x1f47b);
  assert.equal(v.bg, "#211d25");
  assert.equal(v.panel, "#28242e");
  assert.equal(v.accent, "#9e61ff");
  assert.match(v["accent-gradient"], /#7d3ff0/);
  console.log("  PASS: haunted keeps its id and name and uses the Kiro purple palette.");
}

// 2. Contrast.
{
  for (const bg of [v.bg, v.panel, v["panel-subtle"]]) {
    assert.ok(ratio(v.text, bg) >= 4.5, `text on ${bg}`);
    assert.ok(ratio(v.muted, bg) >= 4.5, `muted text on ${bg}`);
  }
  assert.ok(ratio(v.accent, v.panel) >= 3, "accent on panels");
  for (const stop of v["accent-gradient"].match(/#[0-9a-fA-F]{6}/g)) assert.ok(ratio("#ffffff", stop) >= 4.5, `button text on ${stop}`);
  for (const stop of v["user-bubble-bg"].match(/#[0-9a-fA-F]{6}/g)) assert.ok(ratio("#ffffff", stop) >= 4.5, `bubble text on ${stop}`);
  for (const k of ["badge-ro-text", "badge-mut-text", "active-pill-text", "tools-badge-text", "danger"]) {
    assert.ok(ratio(v[k], v["panel-subtle"]) >= 4.5, `${k} on panels`);
  }
  console.log("  PASS: text, buttons, pills and accent meet WCAG AA.");
}

// 3. Darshan light theme.
{
  const dBlock = css.match(/\[data-theme="darshan"\]\s*\{([^}]*)\}/)[1];
  const d = Object.fromEntries([...dBlock.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const entry = THEMES.find((t) => t.id === "darshan");
  assert.ok(entry, "darshan theme is registered");
  assert.match(entry.label, /Darshan/);
  assert.equal(d.bg, "#faf8f2");
  assert.equal(d.panel, "#f1efe6");
  assert.equal(d.accent, "#4b975c"); // 3.1:1 on the panel, the graph needs 3:1 for relation lines and outlines
  assert.equal(d.text, "#2e332f");
  for (const bg of [d.bg, d.panel, d["panel-subtle"]]) {
    assert.ok(ratio(d.text, bg) >= 4.5, `darshan text on ${bg}`);
    assert.ok(ratio(d.muted, bg) >= 4.5, `darshan muted text on ${bg}`);
  }
  for (const stop of d["accent-gradient"].match(/#[0-9a-fA-F]{6}/g)) assert.ok(ratio("#ffffff", stop) >= 4.5, `darshan button text on ${stop}`);
  for (const stop of d["user-bubble-bg"].match(/#[0-9a-fA-F]{6}/g)) assert.ok(ratio("#ffffff", stop) >= 4.5, `darshan bubble text on ${stop}`);
  for (const k of ["badge-ro-text", "badge-mut-text", "active-pill-text", "tools-badge-text", "danger"]) {
    assert.ok(ratio(d[k], d["panel-subtle"]) >= 4.5, `darshan ${k} on panels`);
  }
  console.log("  PASS: darshan theme palette and WCAG AA contrast.");
}

console.log("\nALL THEME TESTS PASSED!");
