# Bugfix: Narrow host permissions and add activeTab

## Problem
`host_permissions` and content-script `matches` used `<all_urls>`. That grants standing access to plain-HTTP remote sites, `file:` and other schemes. The extension's own trust rule (`isTrustworthyUrl`) only accepts HTTPS and HTTP on loopback.

## Expected behavior
1. Host permissions and content-script matches cover only `https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`, `http://[::1]/*`.
2. The manifest declares `activeTab` so a user gesture grants temporary access to the current tab outside those patterns.
3. Docs and privacy text match the manifest.

## Unchanged behavior
- Tool discovery, badge, approval flow and `guardedExecute` behave the same on HTTPS and loopback pages.
- Non-trustworthy frames are still skipped by `getFrameOrigins`.

## Notes
- Chrome ignores ports in match patterns.
- `activeTab` does not run content scripts automatically on non-matching pages. It only allows user-initiated `chrome.scripting.executeScript`.
