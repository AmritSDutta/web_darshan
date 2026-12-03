# Feature: Highlight semantically related content on the visible page

## User story
As a user reading a page, I ask the assistant about a topic and the related words, lines and paragraphs that are on screen get highlighted, so I can find them at a glance.

## Acceptance criteria
1. WHEN the model calls `builtin_read_visible` THEN it receives only text currently inside the viewport of the active tab's top frame (hidden, off-screen, script and style text excluded).
2. WHEN the model calls `builtin_highlight` with passages THEN each case- and whitespace-insensitive occurrence among visible text is highlighted, across inline element boundaries.
3. WHEN a new highlight is applied THEN the previous one is replaced; WHEN `clear` is true THEN all highlights are removed.
4. The result reports `highlighted`, `matched` and `not_found` and contains no page text.
5. The page DOM is not modified, and highlighting is not blocked by the page's CSP.
6. The tools respect the per-tab pause, the active-tab check and the per-turn budget, and are offered only where `builtin_read_page` is.
7. Limits: at most 30 passages, 500 characters each, 300 highlighted ranges.

## Out of scope
Embedding-based similarity, highlighting in subframes or shadow DOM, persistence across navigation.
