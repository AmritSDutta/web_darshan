# Design

- The model supplies the semantics. The extension only reads visible text and draws matches.
- `extension/page-highlight.ts`: tool definitions, `toPageViewCommand()` validation, `pageViewResult()` shaping, and the self-contained `pageViewInPage()` run through `chrome.scripting.executeScript` (actions `read`, `highlight`, `clear`).
- Visible nodes: text nodes whose client rects intersect the viewport, not hidden or `aria-hidden`, not in script/style/svg.
- Matching: one normalized (lowercased, whitespace-collapsed) string over visible nodes with a map back to (node, offset); `indexOf` per passage; `Range` per hit.
- Drawing: `CSS.highlights` entry `webmcp-darshan` plus a constructed stylesheet in `adoptedStyleSheets` (exempt from page CSP).
- Routing: `tools.ts` adds a `view` route; `sidebar.ts` supplies `runView` with the same tab, pause and budget checks as `runRead`.
- `extension/llm-free-highlights.ts`: `rankVisibleText()` (pure) and `llmFreeHighlight()` which drives `pageViewInPage` read, rank, highlight. Lexical only; synonyms are not found.
- `highlightMode` in `types.ts`, `storage.ts`, `options.html/ts`, `sidebar.html/ts`; `buildAgentTools()` omits the two highlight tools in `local` mode.
- No manifest change: `scripting` and the host permissions already cover it.
- Verified in headless Chromium against a sample page: visible-only reading, cross-element match, replace and clear.
- Not verified: injection through `chrome.scripting` in the isolated world on a real tab.
