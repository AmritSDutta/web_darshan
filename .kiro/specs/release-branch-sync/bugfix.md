# Bugfix: CI failure after the 750-character guard, and the maintainer's release branch changes recorded

## Maintainer commits on `release/3.0.0` after PR #29
- `8aeaca1` Memory tab consolidated: the vault row is gone and `chrome.storage.local` is shown as "Miscellaneous"; a second tickbox "Also delete the archive of deleted sessions (OPFS)", off by default, decides whether the archive is deleted; settings decrypt only the keys of the selected providers (`loadSettings({ decrypt })`).
- `7f055f1` options page layout adjustments.
- `624a257` a renderer picker with one entry is hidden; the Graph title is cut to 20 characters (full title on hover); the Graph tab can be disabled with a reason (`setPageTabDisabled`); one shared options footer; side panel footer refined.
- `0592880` `MIN_SESSION_CHARS` is 750: Update (and the graph) need at least 750 characters across all turns, with the count shown.

These change `.kiro/specs/memory-tab/requirements.md` points 2 to 5 (the archive is deleted only when its own tickbox is selected; the vault is no longer listed) and the "short session" limit in `docs/kgraph.mdx`. The specs follow the code.

## Problem
CI failed on `0592880`: three test fixtures sent fewer than 750 characters (`tests/kgraph_runtime.test.mjs`, `tests/kgraph_past.test.mjs`, `tests/root_prompts.test.mjs`), so the ontology step returned "short" where the tests expected a run.

## Expected
The fixtures send more than 750 characters; the guard stays as it is. All tests pass.
