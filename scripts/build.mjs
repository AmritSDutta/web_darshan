// Bundles extension entrypoints into extension/dist/ using esbuild.
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIR = join(ROOT, "extension");
const DIST_DIR = join(EXT_DIR, "dist");

// Model prompts are Markdown files under extension/darshan_kgraph/prompts/, bundled as strings.
export const TEXT_LOADERS = { ".md": "text" };

/** SHA-256 of each extension page, so a page can tell that its HTML changed after the last build. */
export function htmlHashes() {
  const out = {};
  for (const page of ["options.html", "sidebar.html"]) out[page] = createHash("sha256").update(readFileSync(join(EXT_DIR, page))).digest("hex");
  return out;
}

/**
 * The RelateDB engine is copied as is into dist/relate/ (not bundled): pages import it at run time on first
 * use, and the .wasm file ships in the package, never fetched from a remote host.
 */
export const RELATE_FILES = ["relate.js", "relate_bg.wasm", "trap.js", "snippets"];

export function copyRelateEngine() {
  const from = join(ROOT, "node_modules", "@relate", "relate-wasm");
  const to = join(DIST_DIR, "relate");
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const f of RELATE_FILES) cpSync(join(from, f), join(to, f), { recursive: true });
}

export async function buildExtension() {
  mkdirSync(DIST_DIR, { recursive: true });
  copyRelateEngine();
  const define = { __DARSHAN_HTML_HASHES__: JSON.stringify(JSON.stringify(htmlHashes())) };
  await Promise.all([
    build({
      entryPoints: [
        join(EXT_DIR, "background.ts"),
        join(EXT_DIR, "sidebar.ts"),
        join(EXT_DIR, "options.ts"),
        join(EXT_DIR, "doc-theme.ts"),
      ],
      outdir: DIST_DIR,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "chrome116",
      loader: TEXT_LOADERS,
      define,
      logLevel: "silent",
    }),
    // The archive worker: a module worker that imports the engine from dist/relate/ at run time.
    build({
      entryPoints: { "archive-worker": join(EXT_DIR, "darshan_kgraph", "archive", "worker.ts") },
      outdir: DIST_DIR,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "chrome116",
      loader: TEXT_LOADERS,
      logLevel: "silent",
    }),
    build({
      entryPoints: [
        join(EXT_DIR, "content.ts"),
        join(EXT_DIR, "injected.ts"),
      ],
      outdir: DIST_DIR,
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "chrome116",
      loader: TEXT_LOADERS,
      define,
      logLevel: "silent",
    }),
  ]);
}

const isLockError = (err) => /Access is denied|EPERM|EBUSY|resource busy/i.test(String(err?.message || err));

async function buildWithRetry() {
  try {
    await buildExtension();
  } catch (err) {
    if (!isLockError(err)) throw err;
    await new Promise((resolve) => setTimeout(resolve, 500));
    await buildExtension();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await buildWithRetry();
    console.log("Built extension/dist/");
  } catch (err) {
    if (isLockError(err)) {
      console.error(
        "Build failed: Chrome is locking extension/dist/*.js. Remove or reload the unpacked extension in chrome://extensions (or quit Chrome), then retry.",
      );
      process.exit(1);
    }
    throw err;
  }
}
