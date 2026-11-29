# Agent Guide

This file is for coding agents working in the repository. Human-facing setup and usage instructions belong in [README.md](README.md).

## Project purpose

This repository contains a dependency-free Chrome Manifest V3 extension and a local playground for inspecting and executing WebMCP tools exposed through `document.modelContext`.

The extension is loaded unpacked from `extension/`. The playground is served from `public/` by `server.js` and provides a WebMCP polyfill plus sample tools.

## Architecture

- `extension/manifest.json` defines the MV3 extension, permissions, side panel, options page, content script, and service worker.
- `extension/background.js` coordinates tabs, frames, and tool discovery from the service worker.
- `extension/content.js` bridges the extension to the page and injects `extension/injected.js`.
- `extension/injected.js` communicates with `document.modelContext` in the page context.
- `extension/sidebar.html` and `extension/sidebar.js` implement the side panel, tool listing, manual execution, text requests, and voice controls.
- `extension/providers.js` implements Gemini, OpenAI, Anthropic, Ollama, and OpenAI-compatible text requests.
- `extension/gemini-live.js` implements Gemini Live over the official Bidi WebSocket and handles voice tool calls.
- `extension/storage.js` contains provider defaults, supported models and voices, and Chrome local-storage helpers.
- `public/js/webmcp-polyfill.js` provides `document.modelContext` for the local playground.
- `public/js/playground.js` registers and exercises the sample tools.
- `server.js` is a small static HTTP server with no external dependencies.

## Runtime and build model

- There is no bundler, compiler, generated source, or extension build artifact.
- Do not add an install step to the workflow unless dependencies are intentionally introduced.
- `npm start` and `npm run dev` both run `node server.js`.
- The server serves only `public/`; extension files are loaded by Chrome directly.
- The default playground port is 8000 and can be overridden with `PORT`.

## Important invariants

- Keep the extension compatible with Manifest V3 and the minimum Chrome version declared in `extension/manifest.json`.
- Preserve the page/extension boundary: page-context WebMCP access belongs in `injected.js`; extension APIs belong in content scripts, the service worker, or extension pages.
- Tool calls may originate from multiple frames. Preserve frame identity when discovering, displaying, or executing tools.
- Provider-specific request and tool schemas are centralized in `providers.js` and `schema.js`; update all affected provider paths when changing the tool shape.
- Gemini Live voice requires Gemini settings even if another provider is selected for text chat.
- API keys and provider settings must remain in `chrome.storage.local`; never hardcode credentials or commit secrets.
- Keep the playground usable without native WebMCP by maintaining the polyfill contract.

## Safe change workflow

1. Read the relevant source and `README.md` before changing behavior.
2. For extension changes, inspect `extension/manifest.json` and verify that new APIs have the required permission.
3. For provider changes, check text requests, tool declaration conversion, error handling, and Live voice separately.
4. Keep UI changes synchronized between the extension and the playground only when both surfaces intentionally expose the same workflow.
5. Update `README.md` when commands, prerequisites, provider settings, or user-visible behavior change.
6. Update this file when architecture, invariants, or agent-facing workflows change.

## Verification

Use the smallest relevant checks:

- Start the playground with `npm start` and open the local URL.
- Load or reload `extension/` from `chrome://extensions`.
- Confirm the playground tools appear in the side panel.
- Test manual execution with JSON arguments.
- Test the configured text provider and inspect the activity log.
- If changing voice behavior, verify microphone permission and a Gemini Live session.
- Check browser DevTools and the extension service-worker console for errors.

There is currently no automated test suite or build command. Do not claim a full automated test pass unless one is added and run.

## Editing boundaries

- Avoid unrelated refactors in a focused task.
- Do not commit generated files, credentials, local settings, or dependency caches.
- Preserve existing user changes in a dirty worktree.
- Never inspect or expose local secret files or environment values while documenting or debugging configuration.
