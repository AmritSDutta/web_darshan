# Bugfix: Graph tab polish (before Export and Import)

Found while reviewing the Graph tab of 3.0.0 (PR #18, #19). Fixed in the same pull request as Export and Import (PR 8 of `.kiro/specs/darshan-kgraph/tasks.md`), as a prerequisite.

## Problems
1. Zoom sits in the toolbar and Expand in the header row, away from the graph they act on. Expand enlarges the whole Graph card (toolbar, filters, side panel and legend), not the graph.
2. Relation lines are thin, so hovering them rarely shows anything, and the tooltip is the only place the relation name appears.
3. Only the Graph tab uses the full width of the window. Settings and Sessions stay in a 720 px column.
4. The header row holds only the session title and the Expand button, and the tokens the run used are shown only on the Sessions tab.

## Expected
1. Zoom (−, 100%, +) and Expand are overlay controls inside the graph box, top right. Expand makes only the graph box fill the window, with the zoom and Exit controls still inside it. Exit or Escape returns, and selection, filters and zoom are kept.
2. Hovering a relation (or the thin line near it) highlights it and shows its name ("uses", "part of", "leads to", ...) at the middle of the line. The tooltip still gives the full sentence and evidence. Each relation has a wider invisible hit area, so the hover is easy to reach. Names are drawn as plain text.
3. Every tab of the options page uses the full width of the window. Long settings fields stay readable, and the Sessions tab shows the session list and the selected session's actions side by side on wide screens.
4. The header row of the Graph tab shows the session title and, in a smaller font, the tokens the saved runs used: language model calls and tokens per step, or "not reported", never an estimate.

## Unchanged
Keyboard rules, registries, saved view options, layouts, colours and the contrast rules.
