# Feature: Additional Settings save, options Close button, version in the side panel

## Acceptance criteria
1. Additional Settings has its own Save button and status line, in its own form. It saves only `highlightMode`. The main Save no longer saves `highlightMode`, and the "Saved with the Save button above" hint is removed.
2. The options page has a Close button at the top right that closes its tab (`chrome.tabs.getCurrent` + `chrome.tabs.remove`, falling back to `window.close()`).
3. The side panel shows the extension version as fine print (`v2.2.0`) next to the "WebMCP Darshan" title, read from `chrome.runtime.getManifest()`.
4. The version is 2.2.0 in `extension/manifest.json`, `package.json` and `package-lock.json`.

## Notes
- Unsaved edits are not checked on Close.
- Docs no longer hardcode a version in the zip file name or the project description.
