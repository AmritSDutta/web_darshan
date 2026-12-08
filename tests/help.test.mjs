import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";

import { HELP_TOPICS, searchHelp, markParts, queryWords } from "../extension/darshan_kgraph/options/help-content.ts";
import { initHelpSection } from "../extension/darshan_kgraph/options/help-section.ts";

console.log("Running Help tab tests...\n");

// 1. The tab is last, and the topics are complete and searchable.
{
  const html = readFileSync("extension/options.html", "utf8");
  const tabs = [...html.matchAll(/data-page-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(tabs.at(-1), "Help", "Help is the last tab");
  const ids = new Set();
  for (const t of HELP_TOPICS) {
    assert.ok(t.id && !ids.has(t.id), `unique id ${t.id}`);
    ids.add(t.id);
    assert.ok(t.title.trim(), `${t.id} has a title`);
    assert.ok(t.steps.length > 0 && t.steps.every((s) => s.trim()), `${t.id} has steps`);
  }
  assert.equal(searchHelp(HELP_TOPICS, "   ").length, HELP_TOPICS.length, "a blank query shows every topic");
  assert.ok(searchHelp(HELP_TOPICS, "PAUSE").includes("pause"), "case is folded");
  assert.ok(searchHelp(HELP_TOPICS, "pausé").includes("pause"), "accents are folded");
  const both = searchHelp(HELP_TOPICS, "graph zoom");
  assert.ok(both.includes("graph") && both.every((id) => { const t = HELP_TOPICS.find((x) => x.id === id); const hay = [t.title, ...t.steps, t.tip, t.words].join(" ").toLowerCase(); return hay.includes("graph") && hay.includes("zoom"); }), "every word must occur");
  assert.deepEqual(searchHelp(HELP_TOPICS, "zzqx"), [], "no match");
  assert.deepEqual(markParts("Click Pause now", queryWords("pause")), [{ text: "Click ", hit: false }, { text: "Pause", hit: true }, { text: " now", hit: false }]);
  console.log("  PASS: Help is the last tab; topics have titles and steps; search folds case and accents and needs every word.");
}

// 2. The section renders with textContent, marks matches, reports no match, and Clear shows everything.
{
  const html = readFileSync("extension/options.html", "utf8");
  const section = html.slice(html.indexOf('<section id="page-help"'), html.indexOf("</section>", html.indexOf('<section id="page-help"')) + 10);
  const { document } = parseHTML(`<!doctype html><html><body>${section}</body></html>`);
  const help = initHelpSection(document);
  const shown = () => [...document.querySelectorAll(".help-topic")].map((d) => d.dataset.helpId);
  assert.equal(shown().length, HELP_TOPICS.length, "every topic at first");
  assert.ok([...document.querySelectorAll(".help-topic")].every((d) => !d.open), "collapsed at first");
  assert.match(document.getElementById("helpManualLink").getAttribute("href"), /UserManual\.md$/, "links the user manual");

  help.search("api key");
  assert.ok(shown().includes("key"));
  assert.ok([...document.querySelectorAll(".help-topic")].every((d) => d.open), "matches open");
  assert.ok([...document.querySelectorAll(".help-topic mark")].some((m) => /key/i.test(m.textContent)), "matched words are marked");
  assert.match(document.getElementById("helpStatus").textContent, /match(es)? "api key"/);

  help.search("<img src=x onerror=alert(1)>");
  assert.equal(shown().length, 0);
  assert.match(document.getElementById("helpStatus").textContent, /No help topic matches "<img/, "the query is shown as text");
  assert.equal(document.querySelectorAll("img").length, 0, "never parsed as HTML");

  document.getElementById("helpClearBtn").dispatchEvent(new document.defaultView.Event("click"));
  assert.equal(document.getElementById("helpSearch").value, "");
  assert.equal(shown().length, HELP_TOPICS.length, "Clear shows every topic again");
  assert.equal(document.getElementById("helpStatus").textContent, "");

  for (const f of ["extension/darshan_kgraph/options/help-section.ts", "extension/darshan_kgraph/options/help-content.ts"]) {
    assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(readFileSync(f, "utf8")), `${f} never sets HTML`);
  }
  console.log("  PASS: Help renders as text, marks matches, explains no match, and Clear shows every topic.");
}

console.log("\nALL HELP TESTS PASSED!");
