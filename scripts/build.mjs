// Bundles extension entrypoints into extension/dist/ using esbuild.
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIR = join(ROOT, "extension");
const DIST_DIR = join(EXT_DIR, "dist");

export async function buildExtension() {
  mkdirSync(DIST_DIR, { recursive: true });
  await Promise.all([
    build({
      entryPoints: [
        join(EXT_DIR, "background.js"),
        join(EXT_DIR, "sidebar.js"),
        join(EXT_DIR, "options.js"),
      ],
      outdir: DIST_DIR,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "chrome116",
      logLevel: "silent",
    }),
    build({
      entryPoints: [
        join(EXT_DIR, "content.js"),
        join(EXT_DIR, "injected.js"),
      ],
      outdir: DIST_DIR,
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "chrome116",
      logLevel: "silent",
    }),
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildExtension();
  console.log("Built extension/dist/");
}
