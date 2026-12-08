// Bundles extension entrypoints into extension/dist/ using esbuild.
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIR = join(ROOT, "extension");
const DIST_DIR = join(EXT_DIR, "dist");

// Model prompts are Markdown files under extension/darshan_kgraph/prompts/, bundled as strings.
export const TEXT_LOADERS = { ".md": "text" };

export async function buildExtension() {
  mkdirSync(DIST_DIR, { recursive: true });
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
