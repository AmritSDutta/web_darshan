# Bugfix: Save and Test Connection belong with the provider tabs

## Problem
Save and "⚡ Test Connection" configure and verify the Language model, Web search and Decision model tabs. When "Additional Settings" was added, it was placed above the shared action bar, so Save and Test Connection ended up below an unrelated section.

## Expected
- Order on the options page: tabbed provider settings, then the action bar (Save, Test Connection, save status, test result), then Additional Settings, then the legal notice.
- Additional Settings stays inside the same form, so Save still saves it. A one-line hint under it says so.

## Unchanged
No behavior or id changes; only the order of the blocks in `options.html`.
