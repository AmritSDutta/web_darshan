# Tasks: darshan_kgraph (release 3.0.0)

Every pull request targets `release/3.0.0` from its own branch, is reviewed after its CI run finishes, and keeps `npm run typecheck` and `npm test` green. Each PR updates docs and privacy text for what it adds.

## PR 1: Version 3.0.0 and spec (this PR)
- [x] 1.1 Bump version to 3.0.0 in `extension/manifest.json`, `package.json`, `package-lock.json`.
- [x] 1.2 Add `requirements.md`, `design.md`, `tasks.md` under `.kiro/specs/darshan-kgraph/`.

## PR 2: Phase 0, conversation storage (req 0)
- [x] 2.1 `store/db.ts`: open `darshan_sessions` v1 with `session_turns` and `session_meta`.
- [x] 2.2 `store/results-store.ts` basics: `appendTurn`, `listSessions`, `deleteSession`, `clearAll`.
- [x] 2.3 Sidebar: `currentSessionId`, save each completed turn, reset on clear chat and new chat; failure notice.
- [x] 2.4 Setting **Save conversations on this device** and **Clear saved conversations** on the options page.
- [x] 2.5 Update `privacy.html`, `PRIVACY.md`, `AGENTS.md`; keep the smoke test passing.
- [x] 2.6 Tests with a fake IndexedDB: append, order, delete, clear, setting off writes nothing.

## PR 3: Core part 1, types, record and ontology step (req 4.1 to 4.3, 8)
- [x] 3.1 Write `docs/kgraph.mdx` (ontology rules, record format, limits) and add it to `docs/docs.json`.
- [x] 3.2 `core/types.ts`, `core/runtime.ts`, `core/limits.ts`, `core/usage.ts`.
- [x] 3.3 `core/record.ts`: `OntologyRecord` v1, `validateRecord`, `mergeRecords`.
- [x] 3.4 Build: load `prompts/*.md` as text in `scripts/build.mjs`.
- [x] 3.5 `core/ontology.ts` and its prompt: propose, verify, short-session rule, budget note.
- [x] 3.6 Tests with a scripted runtime: verification rules, limits, merge never removes, short session makes no call.

## PR 4: Core part 2, learning path and summary (req 4.3, 4.8)
- [x] 4.1 `core/path.ts` and its prompt: statuses, `onPath`, `path` block, optional chat read.
- [x] 4.2 `core/summary.ts`: summary text used by tools later.
- [x] 4.3 Tests: statuses, ordering of steps, add-and-modify-only rebuild.

## PR 5: Options page tabs and runtime factory (req 1, 2)
The Models section already exists (Settings tab with Test buttons), so it is reused and left alone.
- [x] 5.1 Wrap the existing options content in a **Settings** tab; add the top-level tab shell (`options/page-tabs.ts`), hidden while there is one tab.
- [x] 5.2 `runtime-factory.ts`: `createKgraphRuntime` from the existing chat settings; missing key or base URL named before any request.
- [x] 5.3 Tests with a fake fetch: request shapes, key only in headers, usage mapping, error text without keys, abort, end-to-end with the ontology step.
- [ ] (moved to PR 6) per-provider consent prompt before the first run.

## PR 6: Sessions list and run controller (req 3, 4, 6.1 to 6.4)
- [x] 6.1 `store/session-reader.ts` returns `SessionSources` (the character budget is applied by the core).
- [x] 6.2 Options **Sessions** list, selection, ontology-ready marker, refresh on focus and storage change.
- [x] 6.3 `options/run-controller.ts`: Update, progress, cancel, Retry, Retry the learning path, usage display.
- [x] 6.4 Per-provider consent prompt (stored as `darshan_kgraph_consent`, a list of confirmed provider ids).
- [x] 6.8 Add the **Sessions** tab as a `data-page-tab` panel (the Graph tab comes in PR 7).
- [x] 6.9 Delete session button and a `BroadcastChannel` so an open options page refreshes when the side panel saves a turn.
- [x] 6.5 Save results by session id; drop late runs for deleted sessions; delete derived data with a session.
- [x] 6.6 Keep the Close button at the top of the options page; note that closing cancels a run.
- [x] 6.7 Tests: cancel writes nothing, stale session, session not found, retry paths.

## PR 7: Graph view (req 5, 9.1)
- [x] 7.1 `view/registry.ts` for layouts, renderers, features.
- [x] 7.2 Rings and Force layouts, deterministic.
- [x] 7.3 SVG renderer with keyboard, non-colour cues, plain text only.
- [x] 7.4 Graph section: view radio group, Analyze, Generate learning path, filters, zoom, Expand.
- [x] 7.5 Panel tabs Details, Topics, Glossary.
- [x] 7.6 Persist view options with fallback for unknown ids.
- [x] 7.7 Tests: determinism, contrast over all themes, markup escaping, 30 topics and 150 relations timing.

## PR 8: Export and import of records (req 6.5), with the Graph tab polish
- [x] 8.0 Prerequisite bugfix `.kiro/specs/darshan-kgraph-graph-polish/bugfix.md`: zoom and Expand inside the graph box (Expand enlarges only the graph), relation names on hover, full width on every tab, token usage in the Graph header.
- [x] 8.1 Export JSON of the active record; no keys.
- [x] 8.2 Import with 2 MB limit, validation, target session choice, merge.
- [x] 8.3 Tests: oversize, invalid, mismatched id, merge keeps data.

## PR 9: Annotate and Suggest questions (req 7), after PR 10; their model input is TOON
- [x] 9.1 Annotate module and prompt (up to three details per topic), stored on the topic in the record; validation and merge.
- [x] 9.2 Suggest questions module and prompt, reading links off by default (Web search from Settings, own confirmation), `darshan_kgraph_study:<id>` storage.
- [x] 9.3 Graph tab Study group, topic picking in Topics, details and questions in Details, Questions tab; run controller `startStudy`; tokens per step; mirror carries details. Tests.

## PR 10: Phase 2a, RelateDB mirror and tools (req 10, 11), with the CSP and stale-build bugfix
- [x] 10.0 Bugfix `.kiro/specs/darshan-kgraph-build-csp/bugfix.md`: no inline style attribute (CSP), stale-build banner, usage placeholder.
- [x] 10.1 Add `@relate/relate-wasm`; copy the engine into `extension/dist/relate/` (not bundled); add `'wasm-unsafe-eval'` to the CSP; update `THIRD_PARTY_NOTICES.md`, `permissions.mdx`, `security.mdx`.
- [x] 10.2 `relate/mirror.ts` with lazy `import()`, seed, trap recovery, error envelope.
- [x] 10.3 Read-only guard, TOON output, `darshan_kgraph_query`.
- [x] 10.4 `darshan_kgraph_ontology_summary`; register both in `tools.ts`, running in the side panel against IndexedDB (works with the options page closed), offered only when the chat session has an ontology.
- [x] 10.5 Optional "Session Ontology Context" system prompt block and its setting (Additional Settings).
- [x] 10.6 Tests on the real engine under Node: write refusal with tricky strings and comments, write undo, trap rebuild, session switch, no-ontology result, TOON.
- [x] 10.7 TOON for all structured model input (req 11.8): tool results, the context block, the learning path step's ontology, the ontology step's known topics.

## PR 11: Phase 2b, profiles and past-session search (req 13)
- [x] 11.1 `core/profile.ts`: words, weights, top 25, Jaccard; validation refuses embedding fields.
- [x] 11.2 Save profile at end of each build, including path-step failure; delete with the session.
- [x] 11.3 `darshan_kgraph_search_past_sessions` with live and archived rules (archived source plugs in with PR 12), 12 KB cap, TOON.
- [x] 11.4 **Session search options** (on/off, off by default; threshold) under `darshan_kgraph_past_`.
- [x] 11.5 Tests: matching, cap, off note, query first, no embedding fields anywhere.

## PR 12: Phase 2c, archive, export and import (req 12), with the study and token trim
- [x] 12.0 New spec `.kiro/specs/darshan-kgraph-study-trim/requirements.md`: compact token line with coloured arrows, Annotate removed, reading links always on.
- [ ] 12.1 Spike: confirm OPFS access in a dedicated worker started from the options page and the side panel. Not possible in the build sandbox (no browser); the code follows the engine's documented OPFS rules and is tested on the in-memory engine. To check in Chrome after merging.
- [x] 12.2 `archive/worker.ts`, `archive/service.ts` and `archive/client.ts`: lifecycle, lock retry, timeouts.
- [x] 12.3 Delete flow order, archive write, notices, empty-folder cleanup. Plug the archive into past-session search.
- [x] 12.4 Retention setting tied to "Clear saved conversations".
- [x] 12.5 Cypher export, validated import with journal and rollback, per-session result list.
- [x] 12.6 **Archive** tab with Export and Import tabs, list and Delete archive.
- [x] 12.7 Tests on the real engine (in memory) and a fake worker: rejection cases, journal recovery, round trip, flows.

## PR 13: Phase 3, Session view (req 14)
- [x] 13.1 All-sessions graph from live and archived sessions, Jaccard links with scores, threshold slider (not saved), 200 cap with a left-out note.
- [x] 13.2 Details panel (linked sessions with score and shared words, Open session), keyboard, solid versus dashed, active ring.
- [x] 13.3 Read-only session screen with validated record, Ontology / Learning path view, Details, Topics, Glossary, ← All sessions.
- [x] 13.4 Archive-unavailable notice; tests including 200-node timing and a read-only source check.

## PR 14: Release docs and checks
- [x] 14.1 Docs pages, README (3.0.0 features, docs link, layout), docs index, Chrome Web Store copy (features, storage and data use, CSP note).
- [x] 14.2 Final review of privacy and terms: effective date December 8, 2026 in all four files; "In short" lists what stays on the device; permissions unchanged (only the CSP adds `'wasm-unsafe-eval'`).
- [x] 14.2a Sensitive-sites statement (no banking or other financial sites, no sensitive government, federal or sovereign sites) in README, `PRIVACY.md`, `privacy.html`, `TERMS.md`, `terms.html`, the options page notice, the side panel footer, the docs index and the store description. Checked by `tests/release.test.mjs`.
- [ ] 14.3 **Manual (maintainer):** merge `release/3.0.0` into `main`, then tag and push `v3.0.0` on the merge commit (`git tag v3.0.0 && git push origin v3.0.0`). The release workflow checks the version, runs the tests, builds the zip and attaches it to the GitHub Release. Not done by the agent.
- [ ] 14.4 **Manual (maintainer):** in Chrome, check the OPFS archive (task 12.1): delete a session that has an ontology, confirm it appears on the Archive tab, Download, Import the file back, and open it in the Session view.
- [ ] 14.5 **Manual (maintainer):** upload the zip to the Chrome Web Store with the copy in `docs/chrome-web-store-submission.mdx`. (The manifest `description` was shortened to 128 characters in PR 16.)

## PR 15: Review fixes (REVIEW-3-0-0)
- [x] 15.1 Archive client closes the worker inside its request queue (finding 1).
- [x] 15.2 Privacy tables list every 3.0.0 data flow; exact title note (finding 2).
- [x] 15.3 `INSERT` refused by the read-only scan (finding 3).
- [x] 15.4 No lone surrogates from cutting text or in validated records and profiles (finding 4).

## PR 16: Root address, prompts directory with persona and date, review notes
- [x] 16.1 `.kiro/specs/session-root-address/requirements.md`: root address on profile and record, identity by root address and session id, Sessions tab groups, archive import keeps matches, 👻 Haunted.
- [x] 16.2 `.kiro/specs/prompts-persona-date/requirements.md`: `extension/prompts/` with personas, month date and tool date.
- [x] 16.3 Review notes (REVIEW-3-0-0 re-review): manifest description shortened to 128 characters (checked by a test); old wording in `requirements.md` and `design.md` updated. The two code comments that mention Annotate are kept: they explain why topic `details` from earlier builds are still accepted.

## PR 17: Questions search on request (bugfix), Memory tab (feature)
- [x] 17.1 `.kiro/specs/questions-search-on-request/bugfix.md`: questions first, no page text in the prompt, the model's optional `search` list decides which topics are searched, no search on a failed run.
- [x] 17.2 `.kiro/specs/memory-tab/requirements.md`: Memory tab with store sizes; guarded "Delete all conversations and memory"; keeps API keys, vault key, settings and pause state; open side panels clear their chat.
- [x] 17.3 Thinner tool call and tool result bubbles in the side panel.

## PR 18: Release branch sync (bugfix), unknown unknowns and 1..N order (feature)
- [x] 18.1 `.kiro/specs/release-branch-sync/bugfix.md`: CI fixtures over 750 characters; maintainer commits `8aeaca1`, `7f055f1`, `624a257`, `0592880` recorded; memory-tab spec follows the code.
- [x] 18.2 `.kiro/specs/unknown-unknowns/requirements.md`: unknown unknowns in the same learning path call, guardrails, decision-model cohesion gate with fallback, graph cue and why, Suggest questions as a self-check.
- [x] 18.3 Deterministic Kahn order (`core/order.ts`) and 1..N numbering in the Learning path view (`pathNumbers`, step tags, `aria-label`, Details).

## PR 19: Review findings on unknown unknowns and the 1..N order (bugfix)
- [x] 19.1 `.kiro/specs/unknown-unknowns-review/bugfix.md`: the cohesion gate asks only about candidates code would keep and drops the unchecked ones; `decide` forwards the signal and returns token usage; cohesion question fields framed as untrusted TOON data; every topic in the Learning path view is numbered.

## PR 20: Help tab and user manual (feature)
- [x] 20.1 `.kiro/specs/help-tab/requirements.md`: last options tab Help with a search box, Search and Clear, short topics in `help-content.ts`, matches marked, no-match message.
- [x] 20.2 Root `UserManual.md`: a full plain-language guide (install, setup, side panel, approvals, safety, study maps, memory, privacy, troubleshooting, glossary); README and AGENTS.md point to it.
