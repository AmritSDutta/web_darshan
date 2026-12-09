import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

console.log("Running release wording tests...\n");
const read = (p) => readFileSync(p, "utf8");
const flat = (s) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

// 1. The sensitive-sites statement is in every place the release names.
{
  const long = /Do not use WebMCP Darshan on sensitive sites, such as online banking, payment, brokerage or other financial sites, or sensitive government, federal or sovereign sites/;
  for (const p of ["README.md", "PRIVACY.md", "TERMS.md", "extension/privacy.html", "extension/terms.html", "docs/index.mdx", "docs/chrome-web-store-submission.mdx"]) {
    assert.match(flat(read(p)), long, `${p} carries the sensitive-sites statement`);
  }
  const short = /Do not use on banking or other financial sites, or on sensitive government, federal or sovereign sites\./;
  for (const p of ["extension/options.html", "extension/sidebar.html"]) assert.match(flat(read(p)), short, `${p} shows the short statement`);
  for (const p of ["PRIVACY.md", "TERMS.md"]) {
    const inShort = read(p).split("## 1.")[0];
    assert.match(inShort, /Sensitive sites\./, `${p}: the statement is in the "In short" summary`);
  }
  console.log("  PASS: the sensitive-sites statement is in README, privacy, terms, the extension pages, docs and the store copy.");
}

// 2. Legal pages: one effective date, and the summary lists what stays on the device.
{
  const dates = ["PRIVACY.md", "TERMS.md", "extension/privacy.html", "extension/terms.html"].map((p) => flat(read(p)).match(/Effective:?\**:? ([A-Za-z]+ \d+, \d{4})/)?.[1]);
  assert.equal(new Set(dates).size, 1, `one effective date (${dates.join(" / ")})`);
  for (const p of ["PRIVACY.md", "extension/privacy.html"]) assert.match(flat(read(p)), /saved conversations, session ontologies and the archive of deleted sessions stay on your device/);
  console.log("  PASS: one effective date; the privacy summary lists what stays on the device.");
}

// 3. Release: version agrees, tagging is a manual step, permissions unchanged.
{
  const manifest = JSON.parse(read("extension/manifest.json"));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/, "manifest version is a semantic version");
  assert.equal(JSON.parse(read("package.json")).version, manifest.version, "package.json and manifest versions agree");
  assert.ok(manifest.description.length <= 132, `manifest description fits the store limit (${manifest.description.length})`);
  assert.deepEqual(manifest.permissions, ["activeTab", "sidePanel", "scripting", "webNavigation", "storage"], "no permission added in 3.0.0");
  const tasks = read(".kiro/specs/darshan-kgraph/tasks.md");
  assert.match(tasks, /- \[ \] 14\.3 \*\*Manual \(maintainer\):\*\* merge `release\/3\.0\.0` into `main`, then tag and push `v3\.0\.0`/);
  console.log(`  PASS: version ${manifest.version}, permissions unchanged, tagging left as a manual step.`);
}

console.log("\nALL RELEASE WORDING TESTS PASSED!");
