# Feature: Settings live only on the options page; the side panel shows a compact summary

## User story
As a user, I configure everything on the options page. The side panel stays focused on chat and shows, in small print, which providers are selected.

## Acceptance criteria
1. The collapsible Settings panel is removed from `sidebar.html` and `sidebar.ts`: provider, model, API key, base URL, toggles, Save, Test Connection, the "Full options" link and the duplicate legal notice. The theme selector stays in the header.
2. The header gear button toggles the options page. WHEN the options page is not open THEN it opens (and takes focus). WHEN it is open THEN its tab is closed.
3. A small fine-print line replaces the panel. It shows the first 20 characters of the three selections joined: `LM: provider -> model | Web: provider -> N results | Decide: provider -> model`, with an ellipsis when cut.
4. On hover or keyboard focus, a 3-line tooltip shows the full text, one selection per line.
5. WHEN the language model is not configured THEN the line says so, and clicking it behaves like the gear button.
6. The sidebar reflects changes saved on the options page without a reload (existing `storage.onChanged` path).
7. On the options page, "Highlight related content on the page" moves out of the Language model tab into its own section titled "Additional Settings", placed below and outside the tabbed settings component, inside the same form and saved by the same Save button.
8. No setting is lost: every value editable in the old sidebar panel is editable on the options page.

## Out of scope
New settings, theme changes, changes to the highlight modes themselves.

