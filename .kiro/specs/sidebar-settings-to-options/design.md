# Design

## Side panel
- Remove the `<details id="settingsAccordion">` block from `sidebar.html` and its handlers from `sidebar.ts`: `providerSelect`, `geminiModelSelect`, `modelTextInput`, `settingsApiKey*`, `settingsBaseUrl*`, `settingsConfirmToolCalls`, `settingsSuggestPrompt`, `settingsHighlightMode`, `saveSettingsBtn`, `testConnectionBtn`, `openFullOptionsLink`, `refreshModelUi`, and the unused CSS (`.settings-accordion*`, `.active-model-pill`, `.settings-badge`, `.settings-toggles`, `.settings-actions-*`, `.full-options-link`, `.test-status-box*` if unused elsewhere, `.settings-legal-notice`).
- Keep `refreshProviderUi()` for the Send/Clear enabled state, `localHighlightBtn` visibility (driven by `highlightMode`), and the theme select.
- New `<button id="settingsSummary" class="settings-summary-line" type="button">` under the header. Text via `textContent`, tooltip via a CSS-only 3-line popover (`<span role="tooltip">` with `white-space: pre-line`), also shown on `:focus-visible`.

## Summary text (pure function `summarizeSettings(settings)` in `extension/settings-summary.ts`)
- Lines: `LM: <provider> -> <model>`, `Web: <provider> -> <N> results` (or `Web: off`), `Decide: <provider> -> <model>` (or `Decide: off`). Web search has no model, so the option shown is the result count.
- Fine print: the three lines joined with ` | `, first 20 characters, plus `…` when longer. Tooltip: the three full lines (`white-space: pre-line`), shown on hover and `:focus-within`.
- Not configured: the line reads `Set up in settings` and a click opens the options page.

## Gear toggle
- `chrome.runtime.getContexts({ contextTypes: ["TAB"], documentUrls: [chrome.runtime.getURL("options.html")] })` finds an open options tab (Chrome 116+, equal to `minimum_chrome_version`; no new permission).
- Found: `chrome.tabs.remove(context.tabId)`. Not found: `chrome.runtime.openOptionsPage()`.
- Pure helper `toggleOptionsPage({ runtime, tabs })` so it is testable with fakes.

## Options page
- In `options.html`, move the `highlightMode` label out of `#panel-llm` into `<section id="additional-settings" class="settings-section"><h2>Additional Settings</h2>...</section>` after the tab panels, inside `#settingsForm`. `options.ts` already reads and writes it by id, so no logic change.
- Add a small `.settings-section` style.

## Docs
Update README, `docs/installation.mdx`, `docs/providers.mdx`, `docs/architecture.mdx`, `AGENTS.md`, and the Chrome Web Store screenshot note that mention the sidebar settings panel.

## Tests (minimal, per the test policy)
One case in `tests/smoke.test.mjs`: `summarizeSettings` length and tooltip lines, and `toggleOptionsPage` opens when absent and closes when present. No new test file.

## Risks
- Users who only used the sidebar now need one extra click to the options page; mitigated by the clickable "Set up in settings" line.
- Unverified: `getContexts` behavior for an options tab opened with `open_in_tab`; to be checked in a loaded extension.
