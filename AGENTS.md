# Agent Guide

> [!IMPORTANT]
> - **Be mindful of token usage**: Keep responses, context, and file operations token-efficient.
> - **No subagents without asking**: Never invoke or spawn subagents without explicit user approval.
> - **Git restrictions**: `git commit`, `git push`, and `git stash` are strictly forbidden. Only read-only inspection is allowed: `git status`, `git diff`, and `git log`.
> - **Avoid checking `.env` or credentials**: Never read, inspect, or dump `.env*` files, system environment variables, or private credentials.

This file is for coding agents working in the repository. Human-facing setup and usage instructions belong in [README.md](README.md).

## Project purpose

This repository contains a Chrome Manifest V3 extension (**Web Darshan**; version in `extension/manifest.json`) and a local playground for inspecting and executing WebMCP tools exposed through `document.modelContext`, plus built-in page reading, web search, decision models, and safe Markdown rendering.

The extension is loaded unpacked from `extension/`. The playground is served from `public/` by `server.js` and provides a WebMCP polyfill plus sample tools.

## Architecture

- `extension/manifest.json` defines the MV3 extension, permissions, side panel, options page, content script, and service worker.
- `extension/background.ts` coordinates tabs, frames, and tool discovery from the service worker.
- `extension/content.ts` bridges the extension to the page (`extension/injected.ts` runs in the main world).
- `extension/injected.ts` communicates with `document.modelContext` in the page context.
- `extension/settings-summary.ts` builds the side panel fine print (first 20 characters of `LM: provider -> model | Web: ... | Decide: ...`, full lines on hover) and `toggleOptionsPage()` (the header gear opens the options page, or closes it when open, using `chrome.runtime.getContexts`). Settings are edited only on the options page; the side panel has no settings panel.
- `extension/sidebar.html` and `extension/sidebar.ts` implement the side panel, tool listing, manual execution, and text requests. Tool calls requested by the model pass through `guardedExecute`, which applies the approval prompt and the tab check.
- `extension/providers.ts` implements Gemini, OpenAI, and OpenAI-compatible text requests with live token usage and cached token tracking.
- `extension/model-fetch.ts` (`modelFetch`) is the one fetch for every request that carries a provider key (chat, probes, suggestions, kgraph generate): no redirects, no cookies, 180 s limit per request. Do not call `fetch` directly for a keyed provider request.
- `extension/connection-tester.ts` performs single-turn probe pings across providers to verify credentials and measure round-trip latency.
- `extension/crypto.ts` provides AES-GCM-256 encryption for stored credentials using the Web Cryptography API and a non-extractable master key stored in IndexedDB.
- `extension/storage.ts` contains provider defaults, supported models, and Chrome local-storage helpers with transparent encryption/decryption.
- `extension/darshan_kgraph/store/` saves conversations (3.0.0, Phase 0 of the darshan_kgraph spec in `.kiro/specs/darshan-kgraph/`). `db.ts` is the only file that knows the `darshan_sessions` IndexedDB layout (`session_turns`, `session_meta`), `session-store.ts` appends turns and lists or deletes sessions, and `turn-recorder.ts` is the side panel's thin writer (new session after clear chat, tab switch or provider change; honours the `saveConversations` setting; a failed write shows a notice and never blocks chat).
- `extension/darshan_kgraph/core/` is the ontology core (no chrome, DOM or provider imports): `types.ts`, `runtime.ts` (the `KgraphRuntime` contract), `record.ts` (`OntologyRecord` v1, `validateRecord`, `mergeRecords`), `ontology.ts` (the ontology step: the model proposes, `verifyProposal` checks), `path.ts` (the learning path step: `applyPathProposal` checks statuses, new topics and ordered steps), `summary.ts` (`summarizeOntology`), `json.ts`, `usage.ts`, `limits.ts`. Prompts are Markdown files in `extension/darshan_kgraph/prompts/`, bundled as text (`TEXT_LOADERS` in `scripts/build.mjs`) and exported by `prompts.ts`. Node tests pass fixture prompts instead of importing `prompts.ts`. Rules are documented in `docs/kgraph.mdx`.
- `extension/darshan_kgraph/runtime-factory.ts` builds the core's `KgraphRuntime` from the existing chat settings (no extra settings). `extension/darshan_kgraph/options/page-tabs.ts` turns every `[data-page-tab]` panel of `options.html` into a top-level tab (hidden while there is one). The existing settings live in the `Settings` panel and keep their own inner `settings-tab` tabs.
- `extension/darshan_kgraph/options/` holds the options page parts: `run-controller.ts` (`RunController`: reads the session when Update is pressed, runs the ontology step then the path step, saves each result by session id, cancels, retries; one run at a time), `sessions-section.ts` (the Sessions tab DOM), `consent.ts` (one confirmation per provider, `darshan_kgraph_consent`), `format.ts`, `SessionStore.renameSession` (a name of up to `RENAME_MAX` = 15 characters from the Sessions tab; also written to the saved profile; later turns keep it), `core/gist.ts` (the session gist: one model call of about 100 words, capped at 120, saved by `store/results-store.ts` as `darshan_kgraph_gist:<sessionId>` and deleted with the session; Sessions tab buttons Gist, download and copy; prompt in `prompts/gist.md`), `confirm-dialog.ts` (`confirmDialog`: the themed, centred modal that replaces `window.confirm` for every confirmation on the options page; do not call `window.confirm` there). `store/session-reader.ts` and `store/results-store.ts` are mixed into `SessionStore`: `readSession` (read-only), `loadOntology`, `saveRun` (returns false and writes nothing when the session was deleted), `listOntologyReady`, `loadUsage`. The side panel tells an open options page about new turns over `BroadcastChannel("darshan_sessions")`.
- `extension/darshan_kgraph/view/` is the graph (no framework): `model.ts` (record to view model, filters, details), `registry.ts` (layouts, renderers, features; `resolveId` falls back for unknown saved ids), `defaults.ts` (registers Rings, Force, SVG and the features), `layouts/` (deterministic), `renderers/svg.ts` (text only through `textContent`, one roving tab stop), `nav.ts` (keyboard rules), `styles.ts` (status and relation styles). `options/graph-section.ts` is the Graph tab, and `options/bus.ts` shares the active session and run state between the Sessions and Graph tabs. The Graph tab's "Switch session…" box (`<datalist>`, `format.ts` `pickerChoices`: sessions with an ontology, not the active one) never sets the selection itself: it calls `optionsBus.select(id)`, which the Sessions tab answers through `setSelector` (refused while a run, gist or delete is busy), so the Sessions tab stays the one owner of the selection.
- `extension/darshan_kgraph/relate/` is the RelateDB mirror: `engine.ts` (loads `dist/relate/relate.js` at run time, a fresh module per generation), `schema.ts` (self-contained, parameterised seed statements and the fixed relation map), `readonly.ts` (write-clause scan that ignores strings and comments), `mirror.ts` (`OntologyMirror`: seed, read queries, undo writes and recover from traps by re-seeding). `extension/darshan_kgraph/tools/` holds the side panel tools `darshan_kgraph_query` and `darshan_kgraph_ontology_summary` (routed as `kgraph` in `tools.ts`, offered only when the chat session has an ontology) and the Session Ontology Context block. `core/toon.ts` encodes everything given to a model as TOON. `scripts/build.mjs` copies the engine into `dist/relate/` and bakes HTML hashes into the bundles; `extension/build-check.ts` shows a banner when a page's HTML is newer than its bundle.
- `extension/darshan_kgraph/core/questions.ts` (Suggest questions: checked study questions per chosen topic, the top 80% by `cProbeScore`, at most 8; afterwards, https reading links from `runtime.search` for the topics the model lists in its optional `search` answer, and the top three results per topic given to the model with the topics, saved as a `StudySet` under `darshan_kgraph_study:<id>`). Annotate was removed; topic `details` from earlier builds still validate. `RunController.startStudy` runs Suggest questions under the same rules as Update; `options/format.ts` `renderUsage` draws the compact usage line; `runtime-factory.ts` `createSearch` maps the Web search settings to `runtime.search`.
- `extension/darshan_kgraph/core/profile.ts` (session profiles: top 25 folded words, labels weighted three times, Jaccard; no embeddings) and `core/past-search.ts` (rank by Jaccard over live and, when Session search is on, archived candidates; TOON result capped near 12 KB). The side panel tool `darshan_kgraph_search_past_sessions` lives in `tools/` with the other two; `past-settings.ts` holds the `darshan_kgraph_past_` options. `RunController` writes the profile at the end of each build.
- `extension/darshan_kgraph/archive/` is the archive of deleted sessions: `store.ts` (schema, write, list, prune, literal Cypher export, checked import with `:ImportJournal` rollback and recovery; works on any engine handle), `cypher.ts` (literals), `service.ts` (what the worker does, one request at a time), `worker.ts` (dedicated worker bundled as `dist/archive-worker.js`, opens `opfs://darshan_kgraph_v1`), `client.ts` (page side: lazy worker, 5 s idle close, timeouts, lock retries, OPFS folder checks), `flow.ts` (delete and Clear with the archive in front, retention), `shared.ts` (one client per page). `options/archive-section.ts` is the Archive tab.
- `extension/darshan_kgraph/core/centrality.ts` computes per-topic `cDegree`, `cCloseness` (Wasserman–Faust), `cBetweenness` (Brandes) and `cProbeScore` from the record; the mirror writes them on `:Term`, Suggest questions picks topics by `cProbeScore`, and unknown unknowns survive and sort by their anchor's score. `core/cluster.ts` is session clustering (deterministic Louvain on Jaccard links of top words; seeded or fresh), and `darshan_kgraph/clusters.ts` `reclusterSessions` writes `cCluster` to live profiles and archived `:Session` nodes (seeded after Update, fresh from the Session view's Re-evaluate clusters). Past search returns same-cluster sessions when the current one has a cluster. Docs: `docs/kgraph-centrality.mdx`, `docs/kgraph-clusters.mdx`.
- `extension/darshan_kgraph/session-view/` is the Session view: `model.ts` (pick at most 200 sessions, Jaccard links, details, node size), `data.ts` (live sessions from IndexedDB with computed profiles, archived ones from the archive, record loading with validation), `renderer.ts` (SVG: size by topic count, solid live / dashed archived, active ring, scores on links). `options/session-view-section.ts` is the tab (read-only except Re-evaluate clusters, which writes only `cCluster`); it reuses the registered layouts and the ontology renderer for the session screen.
- `extension/prompts/` holds every prompt except the decision model's (one Markdown file each; `personas/` and `fragments/` beside them). `prompts/index.ts` renders them: `{persona}` from the `persona` setting and the month-resolution date; `schema.ts` `systemInstruction` and `withToolDate` use it. Node tests load `.md` through `tests/support/md-loader.mjs`. `extension/darshan_kgraph/core/root.ts` defines the root address and the session pair (`sameSession`, `sessionKey`); `darshan_kgraph/page-root.ts` records which web page each recently active tab shows (background) so the Sessions tab can group by site.
- `extension/darshan_kgraph/memory.ts` measures each store (`measureMemory`: exact, estimate or unavailable, never 0 for unknown) and deletes every memory but the API keys, vault key, settings and pause state (`deleteAllMemory`, refuses without confirmation); `options/memory-section.ts` is the Memory tab, and the side panel clears its chat on the `darshan_memory` broadcast.
- `extension/darshan_kgraph/options/help-content.ts` holds the Help tab topics as plain data (`HELP_TOPICS`, `searchHelp`, `markParts`), and `options/help-section.ts` renders them with `textContent` (search box, Search and Clear, `<mark>` on matches). Keep the topics and the root `UserManual.md` (the full guide for non-technical users) in step with user-visible changes.
- `extension/darshan_kgraph/core/order.ts` `orderPath` is the deterministic Kahn order of a learning path (status, then priority by `cProbeScore`, then topic id); `view/model.ts` `pathNumbers` and `stepText` number the Learning path view 1..N. `core/path.ts` `cohesionGate` rates the unknown unknowns that `applyPathProposal` would keep in one call to `runtime.rate` (from the Decision model settings, `runtime-factory.ts` `createRate`; `decision/index.ts` `decideMany` sends several named score questions about one state in one request, takes a `signal` and returns provider token usage; a candidate stays at `COHESION_MIN_SCORE` 4 of 5 or above), framing the fields as untrusted data (`cohesionState`), and keeps them when it is absent or fails.
- `extension/styles.css` implements the appearance system with 6 theme palettes (Aurora, Ocean Teal, Sunset Cyberpunk, Haunted (Kiro classic purple since 3.0.0; id and name unchanged), Vibrant Light, Classic Dark) applied via `data-theme` on extension roots, and uses Lora serif font for UI text.
- `extension/utils.ts` resolves frame origins from `webNavigation`, checks whether a URL is trustworthy, and encodes tool names.
- `extension/schema.ts` normalizes tool schemas, applies `capTools()` (max 20 tools, 40,000 characters total across names/descriptions/schemas), and converts tools to Gemini/OpenAI shapes.
- `extension/tools.ts` unifies page tools with built-ins (`page-read`, `page-highlight`, `web`, `decision`, `dictionary`, `math`) via `buildAgentTools()` and dispatches execution through `executeRouted()`.
- `extension/page-highlight.ts` provides `builtin_read_visible` (text currently in the viewport) and `builtin_highlight` (the model passes verbatim passages; matching and drawing run in the page through `pageViewInPage` and the CSS Custom Highlight API, so the DOM is not modified). Both run in the top frame only and obey the per-tab pause and active-tab checks.
- `extension/llm-free-highlights.ts` is the AI-free alternative, chosen by the `highlightMode` setting (`local` default, `llm`). It reads the visible text through `pageViewInPage`, ranks sentences and lines against the prompt box text (stop words, light stemming, BM25) and highlights the winners. In `local` mode `buildAgentTools()` does not offer `builtin_read_visible` or `builtin_highlight`, and the sidebar Highlight button runs the matcher with no provider call.
- `extension/copy-reply.ts` builds the copy button under each assistant reply (`navigator.clipboard.writeText`, no permission). `extension/chat-history.ts` keeps the side panel's in-memory transcript of the visible chat; after a provider change (which clears the model's `history`) it offers `builtin_read_chat_history`, routed as `history` in `tools.ts`, with the turns the new provider was not given. `extension/save-gate.ts` keeps the model settings Save disabled until Test Connection passes (`nothingToTest` for providers set to None) and closes it on any edit and after a save.
- `extension/approval.ts` implements the 60-second timed approval helper (`askWithTimeout`) reused by guarded execution and the egress guard; `extension/date-suffix.ts` stamps the current month/year onto prompts and search queries; `extension/doc-theme.ts` applies persisted themes to standalone doc pages (`privacy.html`, `terms.html`).
- Legal documents: `extension/terms.html` and `extension/privacy.html` are the source of truth (Maintainer Amrit Shankar Dutta, India law, Kolkata courts). `LICENSE` is proprietary, `THIRD_PARTY_NOTICES.md` holds bundled package licenses, and `TERMS.md`/`PRIVACY.md` are the full public copies (the Chrome Web Store policy URLs) of the two HTML pages and must be kept in step with them. When a host, permission, stored item or data flow changes, update `privacy.html` (the host and permission check in `tests/smoke.test.mjs` fails otherwise).
- `public/js/webmcp-polyfill.js` provides `document.modelContext` for the local playground.
- `public/js/playground.js` registers and exercises the sample tools.
- `server.js` is a small static HTTP server with no external dependencies.
- `tests/security_remediation.test.mjs` validates security controls (base URL assertions, capTools limits, injected frame expectReadOnly enforcement, and guarded execution safety) via Node.
- `tests/major_usecases.test.mjs` provides hermetic tests for 10 major use cases (tool encoding, schema templating, Gemini/OpenAI mappings, result capping, AES-GCM vault, provider readiness, diagnostic probes, WebMCP polyfill, and trustworthy URLs).
- `tests/smoke.test.mjs` holds the high-level end-to-end checks: manifest invariants, and a full Gemini and OpenAI-compatible chat turn with a faked `fetch`.
- `tests/highlight.test.mjs` covers highlight command validation, tool offering per `highlightMode`, the AI-free ranking and its flow, and the in-page function paths that need no browser.
- `tests/features.test.mjs` validates the built-in tools, unified routing, per-turn budgets, markdown safety, and UI guards via Node.

## Runtime and build model

- `package.json` uses `markdown-it` (runtime) and `esbuild`, `typescript`, `chrome-types`, `@types/markdown-it` (dev). Extension sources are TypeScript (`extension/**/*.ts`); `scripts/build.mjs` (`npm run build`) bundles them into `extension/dist/`.
- `npm run typecheck` runs `tsc --noEmit` against `extension/**/*.ts` using the `chrome-types` definitions.
- `npm start` and `npm run dev` both run `node server.js`.
- `npm test` builds the bundles, then runs `tests/security_remediation.test.mjs`, `tests/major_usecases.test.mjs`, and `tests/features.test.mjs`, and `tests/highlight.test.mjs` with `node --experimental-strip-types` so the tests can import the TypeScript sources directly.
- The server serves only `public/`; extension files are loaded by Chrome directly.
- The default playground port is 8000 and can be overridden with `PORT`. The server binds to `127.0.0.1` by default; `HOST` overrides the address.

## Important invariants

- Keep the extension compatible with Manifest V3 and the minimum Chrome version declared in `extension/manifest.json`.
- Preserve the page/extension boundary: page-context WebMCP access belongs in `injected.ts`; extension APIs belong in content scripts, the service worker, or extension pages.
- Tool calls may originate from multiple frames. Preserve frame identity when discovering, displaying, or executing tools.
- Cross-origin tool discovery is opt-in: pass `fromOrigins` only when `includeCrossOriginTools` is on, and only with potentially-trustworthy origins.
- Every model-initiated tool call goes through `guardedExecute` in `sidebar.ts`. Only the manual Execute button may call `executeTool` directly. `guardedExecute` dynamically refreshes frame origins from `webNavigation` before prompting and re-checks post-approval to prevent origin drift. Mutating tools in subframes cannot be executed under `expectReadOnly: true`.
- Tool declarations are strictly bounded by `capTools()` to at most 20 tools and 40,000 characters total across all tools.
- Base URLs are universally verified with `assertSecureBaseUrl()`.
- Everything that arrives from the page bridge is untrusted. Render it with `textContent`, never `innerHTML`.
- Tool calls and chat history belong to the tab whose tools are listed (`toolsTabId`); they must not carry over to another tab.
- Provider-specific request and tool schemas are centralized in `providers.ts` and `schema.ts`; update all affected provider paths when changing the tool shape, including the approval gate.
- Extension pages run under the CSP in `extension/manifest.json`: no inline script, no inline style, no remote subresources. Keep styles in CSS files and toggle classes instead of `style.display`.
- The extension's theme engine applies strictly to extension pages (`sidebar.html`, `options.html`); never inject theme styles, CSS overrides, or visual modifications into inspected web pages or the local playground (aside from the isolated Shadow DOM visibility banner in `page-banner.ts`).
- API keys and provider settings must remain in `chrome.storage.local`; never hardcode credentials or commit secrets.
- Keep the playground usable without native WebMCP by maintaining the polyfill contract.

## Safe change workflow

1. Read the relevant source and `README.md` before changing behavior.
2. For extension changes, inspect `extension/manifest.json` and verify that new APIs have the required permission.
3. For provider changes, check text requests, tool declaration conversion, and error handling separately.
4. Keep UI changes synchronized between the extension and the playground only when both surfaces intentionally expose the same workflow.
5. Update `README.md` when commands, prerequisites, provider settings, or user-visible behavior change.
6. Update this file when architecture, invariants, or agent-facing workflows change.
7. `.kiro/steering/*.md` only point to sections of this file and hold no copied content. Edit this file; update the pointers only if section names change.

## Verification

### Test policy: keep tests minimal

- Add tests only when asked, or when a change would otherwise have no automated check.
- Prefer one high-level, hermetic test per user-visible flow or invariant over many unit tests. Put such checks in `tests/smoke.test.mjs`.
- Hermetic means no network, no real browser, no real credentials: fake `fetch`, `chrome.*` and DOM objects.
- Before adding a test, check whether an existing test already covers the flow, and extend it instead. Never add a test for the same behavior twice.
- Do not assert exact counts of tools, tests, or providers.

Use the smallest relevant checks:

- Start the playground with `npm start` and open the local URL.
- Load or reload `extension/` from `chrome://extensions`.
- On Windows, unload the unpacked extension (or quit Chrome) before running `npm run build` / `npm test`; Chrome locks `extension/dist/injected.js` and `extension/dist/content.js`, which surfaces as `Access is denied`.
- Confirm the playground tools appear in the side panel.
- Test manual execution with JSON arguments.
- Test the configured text provider and inspect the activity log.
- Ask the model for a change to the page, then approve and decline it from the side panel; confirm that a read-only tool runs without a prompt.
- Check browser DevTools and the extension service-worker console for errors.
- Run the automated test suite: `npm test` (or `node --experimental-strip-types tests/security_remediation.test.mjs`, `node --experimental-strip-types tests/major_usecases.test.mjs`, or `node --experimental-strip-types tests/features.test.mjs`).

## Editing boundaries

- Avoid unrelated refactors in a focused task.
- Do not commit generated files, credentials, local settings, or dependency caches.
- Preserve existing user changes in a dirty worktree.
- Never inspect or expose local secret files or environment values while documenting or debugging configuration.
