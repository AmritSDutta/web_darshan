# Feature: Help tab and user manual

Requested by the maintainer after the PR 19 review passed. The extension adds a last options tab, **Help**, with short, searchable directions for everyday use, and a root `UserManual.md` with the full guide for non-technical readers. Shipped in PR 20 of `.kiro/specs/darshan-kgraph/tasks.md`.

## R1. Help tab
1. `options.html` gets a last page tab, `data-page-tab="Help"` (`#page-help`), after Memory. The tab order becomes Settings, Sessions, Graph, Session view, Archive, Memory, Help.
2. At the top there is a search box (`#helpSearch`, type `search`), a **Search** button and a **Clear** button. Pressing Enter or **Search** runs the search, and typing also filters as you go. **Clear** empties the box and shows every topic again, collapsed.
3. The topics live in `extension/darshan_kgraph/options/help-content.ts` (`HELP_TOPICS`) as plain data: a title, a few numbered steps, an optional tip and extra search words. Each topic answers one task in plain words, such as getting started, adding an AI key, chatting with a page, approving changes, pausing a tab, highlighting, saved sessions, the graph, study questions, the archive, deleting data, appearance, and troubleshooting.
4. The search (`searchHelp`) folds case and accents. A topic matches only when every word of the query occurs in its title, steps, tip or extra words. Matching topics open, the others hide, and the matched words are marked with `<mark>`. When no topic matches, a status line says so and suggests other words. The status line reports how many topics are shown.
5. All text is set with `textContent` and element creation, with no `innerHTML`, inline script or inline style (the options page CSP).
6. The tab says where the full guide is: `UserManual.md` in the repository, linked on GitHub.
7. The Help tab has no settings and stores and sends nothing.

## R2. User manual
1. `UserManual.md` in the repository root is written for people who are not technical. It explains what the extension is for, how to install it, how to set it up, and each tab and side panel control. It also covers safe use (sensitive sites, Pause, approvals), privacy in plain terms, and common problems with fixes.
2. Plain words, short sentences and numbered steps. Technical terms appear only where they are a button or setting name, and are explained once.
3. No exact counts of tools, providers or tests.
4. `README.md` and `AGENTS.md` mention the Help tab and the manual.

## Checks
`tests/help.test.mjs` is hermetic and uses `linkedom`. It checks that:
- Help is the last tab;
- every topic has a title and steps;
- search folds case and accents, needs every word, and marks matches;
- **Clear** shows all topics;
- the no-match message appears;
- no `innerHTML` is used in the Help files.

The tab-order assertion in `tests/memory.test.mjs` is updated.
