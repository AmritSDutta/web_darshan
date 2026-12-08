# Feature: Memory tab with store sizes and one guarded delete of all conversations and memory

Raised by the maintainer on 2026-12-09 (REVIEW-3-0-0, added requirement). Shipped in PR 17 of `.kiro/specs/darshan-kgraph/tasks.md`.

## Acceptance criteria
1. **New tab.** A sixth top-level tab, **Memory**, a `data-page-tab` panel in `extension/options.html`, after Archive.
2. **Memory use.** The tab shows one row per store and the total, read when the tab is opened and again after a delete:
   - IndexedDB `darshan_sessions`: summed from its rows, marked as an estimate (the browser adds its own overhead). A database that does not exist is 0, and measuring never creates it.
   - IndexedDB `webmcp_darshan_secure_vault`: not available. The browser does not report one database's size and the key cannot be read out; the row says so and points to the browser's estimate.
   - `chrome.storage.local` and `chrome.storage.session`: `getBytesInUse(null)`, exact.
   - OPFS archive: the sum of its files, exact; while a worker holds the files, the browser's `usageDetails.fileSystem`, marked as an estimate.
   - The total sums what could be read and is labelled "estimate" or "at least" when a part is estimated or not available. A size that cannot be read is "not available", never 0. The browser's own `navigator.storage.estimate()` usage is shown below when it reports one.
   - Works on Chrome 116; nothing leaves the device; no permission is added.
3. **Tickbox and button.** A tickbox, not selected by default (`autocomplete="off"`, cleared on load), and a button **Delete all conversations and memory**, disabled until the tickbox is selected. The delete function itself also refuses without confirmation. The tickbox is cleared after the delete and whenever the tab is shown again.
4. **Deleted.** All saved conversations with each session's ontology, learning path, token usage, study set and profile (`darshan_sessions` cleared); the whole archive folder in OPFS, with no copy kept first; the list of recently active tabs (`darshan_kgraph_tab_history`, `darshan_kgraph_extension_tabs`); the chat on screen in an open side panel, which clears its chat and starts a new session as its Clear button does. Open side panels are told first (`BroadcastChannel("darshan_memory")`) and close their archive worker so the archive can be deleted.
5. **Kept.** The API keys, the vault key, every setting in `chrome.storage.local` (providers, models, base URLs, theme, persona, archive retention, session search, view options, the one-time confirmations) and the pause state of each tab.
6. **Notice.** After the delete the tab lists what was deleted and what was kept, and shows the new sizes. When a part fails, the notice starts "Not everything was deleted", names that part with the reason, and lists what was deleted.
7. **Text.** `README.md`, `docs/kgraph.mdx`, `PRIVACY.md` and `extension/privacy.html` name the Memory tab and the button and say what it keeps.
8. **Check.** `tests/memory.test.mjs` (hermetic, fake IndexedDB and storage areas, the real vault code): without the tickbox nothing is deleted; with it the conversations, the archive and the tab list are gone, and the API keys (still decrypting), the vault key (row checked in IndexedDB), the settings and the pause state remain. It also checks a failed part, the size kinds and that measuring creates no database.

## Changed after PR 17 (maintainer commit `8aeaca1`)
- The vault row is gone; `chrome.storage.local` is listed as "Miscellaneous".
- The archive is deleted only when a second tickbox, "Also delete the archive of deleted sessions (OPFS)", off by default, is selected; otherwise it is kept and the notice says so.

## Also in PR 17
Side panel: the tool call and tool result bubbles are thinner (smaller type, regular weight, lighter border and padding).
