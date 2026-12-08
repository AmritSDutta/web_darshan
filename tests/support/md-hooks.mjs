// Lets Node import Markdown prompt files as strings, the same way esbuild bundles them (loader "text").
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function load(url, context, nextLoad) {
  if (url.startsWith("file:") && url.endsWith(".md")) {
    return { format: "module", shortCircuit: true, source: `export default ${JSON.stringify(readFileSync(fileURLToPath(url), "utf8"))};` };
  }
  return nextLoad(url, context);
}
