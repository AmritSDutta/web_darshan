# Design: darshan_kgraph

## Module layout

```
extension/
  darshan_kgraph/
    core/            types.ts, runtime.ts (KgraphRuntime), record.ts (OntologyRecord, validate, merge),
                     ontology.ts, path.ts, limits.ts, usage.ts, summary.ts
    (prompts)        moved to extension/prompts/ with every other prompt (see .kiro/specs/prompts-persona-date/requirements.md)
    store/           db.ts (darshan_sessions), session-reader.ts, results-store.ts, profile.ts
    runtime-factory.ts   builds KgraphRuntime from the existing chat settings
    view/            graph.ts, registry.ts, layouts/{rings,force}.ts, renderers/svg.ts,
                     filters.ts, panel.ts (Details, Topics, Glossary), a11y.ts
    options/         page-tabs.ts, sessions-section.ts, graph-section.ts, run-controller.ts
    relate/          (Phase 2) mirror.ts, seed.ts, query.ts, toon.ts, archive-client.ts, archive-worker.ts
    session-view/    (Phase 3) all-sessions.ts, session-screen.ts
```

`core/` and `view/` do not import chrome APIs. Only `store/`, `runtime-factory.ts` and `options/` do. The options page imports the sections from `options.ts`.

## Phase 0: session storage

- Database `darshan_sessions`, version 1. Stores: `session_turns` (keyPath `id`, index `bySession` on `sessionId`), `session_meta` (keyPath `key`).
- The sidebar owns a `currentSessionId` (uuid) next to `history`. `clearChatHistory()` and a new chat reset it. After each completed turn it calls `appendTurn({ sessionId, userPrompt, agentMessage })`. The call is fire-and-forget with a caught error.
- `session_meta` keys: `session:<id>` (title, createdAt, updatedAt, turnCount), `darshan_kgraph_ontology:<id>`, `darshan_kgraph_usage:<id>`, later `darshan_kgraph_study:<id>` and `darshan_kgraph_profile:<id>`.
- `deleteSession(id)` is the only deletion path. It removes turns, meta and every derived key in one readwrite transaction. Phase 2 puts the archive step in front of it.
- Setting `saveConversations` (default true) in `chrome.storage.local`.

## Session reader

`readSession(id)` opens a readonly transaction, reads turns by `bySession`, sorts by `turnNumber`, emits `{sender:'user', text}` and `{sender:'assistant', text}` for non-empty fields. It returns `null` when no turns and no meta exist ("Session not found"). `toSources(messages)` applies the character budget (newest part kept, `truncated` flag) and returns `SessionSources`.

## Core contract

```ts
interface KgraphRuntime {
  generate(req: { system: string; prompt: string; signal: AbortSignal }): Promise<{ text: string; usage?: TokenUsage }>;
  decide?(q: TypedQuestion, signal: AbortSignal): Promise<{ answer: TypedAnswer; usage?: TokenUsage }>;
  search?(query: string, signal: AbortSignal): Promise<SearchHit[]>;
  now(): number;
  makeId(): string;
}
```

`runOntologyStep(sources, existing, runtime)` returns `{ record, usage, notes }`. `runPathStep(record, sources?, runtime)` returns the same. Both are pure apart from runtime calls and write nothing; the caller saves. `validateRecord(x)` returns `{ ok, record } | { ok:false, reason }`. `mergeRecords(a, b)` never removes topics or relations.

Verification in code after the model answers: session topics must occur in the session text (case and accent folded), general topics need a relation to a session topic, relation kinds are `session` or `general`, relation types come from a fixed list, limits 30 topics and 150 relations, duplicates merged.

## Runtime factory

`createKgraphRuntime(settings)` (in `runtime-factory.ts`) reads the chat settings already saved (provider, model, base URL, decrypted key from `loadSettings()`), checks them with `assertLanguageModelReady` (a `KgraphStepError` that names the missing setting), and returns a runtime whose `generate` makes one non-streaming request to Gemini, OpenAI or an OpenAI-compatible endpoint, with the key in a header and usage mapped only when the provider reports it. Errors carry the provider's status and text (cut to 300 characters) and never the key. `decide` and `search` stay undefined until the optional steps need them, then they map from the existing Decision model and Web search settings.

## Options page tabs

`options.html` keeps all existing settings inside `<section data-page-tab="Settings">`. `options/page-tabs.ts` turns every `[data-page-tab]` panel into a tab button in `#pageTabs`, hides the bar for a single tab, supports arrow keys, Home and End, and reads the URL hash. A later PR adds a view by adding a panel and an init module; nothing in the Settings tab changes. The settings' own inner tabs use different classes (`settings-tab`) and are not affected.

## Run controller

One controller per options page. State: `idle | ontology | path | done | failed`. Holds an `AbortController`, the `sessionId` captured at start, and a `startedAt` read snapshot. On finish it calls `saveResult(sessionId, record)`, which refuses when the session no longer exists, and refreshes the Graph section only when `sessionId === activeSessionId`. `beforeunload` is not blocked; closing the page aborts the run and nothing is written.

## Graph view

- `OntologyGraph` takes a record and a view state. Registries: `layouts`, `renderers`, `features`. Each entry has `id`, `label`, and an implementation. The selector UI is built from the registry contents.
- Rings layout: main topic centre, rings by hop distance, angle by stable sort of ids. Force layout: fixed seed, fixed iteration count, positions rounded; same input gives same output.
- SVG renderer: one `<g>` per node and edge, `tabindex`, roles and labels, text through `textContent`. Relation types use dash patterns and markers in addition to colour. Statuses use fill plus a letter badge.
- Colours come from CSS variables per extension theme, checked for AA contrast in a test over every palette in `styles.css`.
- Persisted view options: `darshan_kgraph_view_layout`, `darshan_kgraph_view_renderer`, `darshan_kgraph_view_features`.

## Phase 2

- Mirror: `@relate/relate-wasm` loaded by `await import()` in `relate/mirror.ts` the first time a query tool or the archive runs. `seed(record)` clears the in-memory graph and runs one self-contained statement per node and relation, with parameters and a fixed relation-name map. `WebAssembly.RuntimeError` triggers rebuild and re-seed once.
- Query: write-clause scan strips strings and comments, then rejects `CREATE MERGE SET DELETE REMOVE DROP CALL` style writes. A result flagged as writing is rolled back and refused. Output is TOON.
- Tools: registered in `tools.ts` as built-ins and run in the side panel. The active session is the side panel's `currentSessionId`. Each tool reads the saved record from `darshan_sessions` directly, seeds a side-panel-local mirror (lazy wasm import) and answers. No message passing to the options page and no dependency on it being open. The options page builds its own mirror only if the Graph section needs one. The mirror and seed code are page-agnostic modules.
- Archive: `archive-worker.ts` is a dedicated `Worker` bundled by esbuild, started by the page that needs it. The exclusive OPFS lock means two pages never hold the archive at once; lock retry covers it. `archive-client.ts` owns lifecycle (lazy start, 5 second idle terminate, timeout terminate, lock retry). Export builds literal Cypher; import runs the script in a throw-away in-memory Relate first, then merges with a `:ImportJournal` node.
- Profiles: `profile.ts` folds text (lowercase, NFKD, strip marks), removes stop words (small English list), counts with weights, and keeps the top 25. Jaccard on word sets.
- CSP: add `'wasm-unsafe-eval'` to `script-src` only.

## Phase 3

`session-view/` builds nodes from `listSessions()` and the archive, links by Jaccard on profiles, and reuses layout and renderer registries with node and edge adapters. The session screen reuses `graph.ts` and the panel with actions removed (a `readOnly` flag).

## Tests

Node tests with `--experimental-strip-types`, added to the `npm test` script. Fakes: `fake-indexeddb`-style in-repo fake (small, no new dependency unless needed), a `chrome` stub, a scripted `KgraphRuntime`. Per phase: record validation and merge, verification rules, reader order and budget, run controller cancel and stale-session drop, layout determinism, contrast over palettes, escape of untrusted text, and the smoke test for privacy text.

## Docs

`docs/kgraph.mdx` (rules, schema, Session view), updates to `architecture.mdx`, `permissions.mdx`, `security.mdx`, `lifecycle.mdx`, `docs/docs.json` navigation, `README.md`, `AGENTS.md` architecture list, `privacy.html`, `PRIVACY.md`. Counts stay approximate.
