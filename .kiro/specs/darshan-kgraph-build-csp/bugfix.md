# Bugfix: CSP error on the Graph tab, and a stale build that hides fixes

Found while reviewing PR #20 in Chrome. Fixed in the same pull request as PR 10 of `.kiro/specs/darshan-kgraph/tasks.md`.

## Problems
1. `chrome://extensions` lists an error from the Graph tab at `svg.setAttribute("style", ...)`. The extension page CSP (`style-src 'self' https://fonts.googleapis.com`) refuses inline `style` attributes.
2. After updating, token usage in the Graph header, the relation names on hover and Expand did nothing. The error report showed that the loaded `extension/dist/options.js` was older than PR #20: it had no hover areas and never filled the usage line, and its Expand toggled a class the new stylesheet no longer styles. `extension/dist/` is not in git, so a pull updates the HTML and CSS (loaded as they are) but not the scripts until `npm run build` runs again. Nothing told the user.
3. The Graph header row was empty for a session with no recorded run (for example an imported record), so it looked broken.

## Expected
1. The renderer sizes the SVG through its style object (`svg.style.width`, `svg.style.height`), which the CSP allows. No inline `style` attribute is set anywhere in the extension.
2. The build records a SHA-256 of `options.html` and `sidebar.html` in each page's bundle. At start each page hashes its own HTML; when they differ, a banner at the top says to run `npm run build` and reload the extension. A failed check never blocks the page.
3. With no recorded run, the Graph header says "Tokens: no run recorded for this session yet."

## Unchanged
Expand, hover and the usage line themselves (they work once the bundle matches the HTML).
