# Requirements: Session ontology and learning path in the options page (darshan_kgraph)

Release: 3.0.0. Type: new feature for this extension (TypeScript, Manifest V3, no UI framework).

The behaviour comes from the Kgraph subsystem of another project (bAssistant). Its requirements were copied here and adapted to this codebase. Decisions that differ from the source text are listed in "Decisions" at the end.

## Introduction

The extension builds a **session ontology** (topics and typed relations) and a **learning path** (statuses Covered, Missed Prior, Cover Next, and ordered "leads to" steps) from a stored conversation, then draws it in the **options page**.

The extension does not store conversations today: the side panel keeps chat history in memory only. This spec therefore starts with **Phase 0**, which stores conversations per session in IndexedDB. The user then picks a stored session, the extension reads it, builds the ontology and learning path, and shows the result in the options page. The user picks a **language model**, a **search** option and an optional **decision model**, each with its own key, reusing the settings the extension already has.

The work is split in four phases. All phases ship in 3.0.0 as separate pull requests into `release/3.0.0` (see `tasks.md`).

- **Phase 0** (requirement 0): store conversations per session.
- **Phase 1** (requirements 1 to 9): model settings, reading sessions, building the ontology and learning path, and the options page graph.
- **Phase 2** (requirements 10 to 13): the RelateDB mirror, a read-only query tool, an archive of deleted sessions with export and import, and past-session search. Phase 2 uses no embeddings of any kind.
- **Phase 3** (requirement 14): the Session view, a graph of all sessions (live and archived) with a read-only session screen. It uses no embeddings either.

In this document:

- **Session** is one stored conversation in the extension's IndexedDB, identified by a session id.
- **Session reader** is the extension module that returns a session's conversation from IndexedDB. The ontology code never touches IndexedDB itself.
- **darshan_kgraph core** is the ontology, learning path, projection, validation and graph-view code written in this repository under `extension/darshan_kgraph/`. It has no dependency on chrome APIs, the DOM (except the view modules), storage or the clock.

## Baseline (what the core provides, from the source subsystem)

- The workflow takes `SessionSources` (`sessionId`, `messages` with `sender` and `text`, canvas labels, reference URLs, image texts). The ontology uses the chat; the other inputs are optional and stay empty here.
- `KgraphRuntime` is the only host contract of the core: `generate` (language model), optional `decide` (decision model), optional `search`, `now` and `makeId`. The core never reads keys, storage or the clock itself. The extension builds the runtime from saved settings.
- The record is `OntologyRecord` (`version: 1`). The learning path is written into the same record (`status`, `onPath`, `path` block). Rebuilds only add and modify.
- The graph is `OntologyGraph` with registered layouts (Rings, Force) and registered renderers (SVG in 3.0.0; the registry accepts more), in an Ontology view and a Learning path view.

## Requirements

### 0. Phase 0: store conversations per session

1. The side panel SHALL save each chat turn to IndexedDB as it completes, under a session id. A session starts with the first turn after the panel opens, after "clear chat", or after the user starts a new chat.
2. Database `darshan_sessions` (separate from the key vault database) SHALL hold `session_turns` (`id`, `sessionId`, `turnNumber`, `userPrompt?`, `agentMessage?`, `timestamp`) with an index on `sessionId`, and `session_meta` (key-value, includes the session title and updated time). Opening it SHALL be a versioned upgrade.
3. Only the user prompt and the final assistant text SHALL be stored. Tool call payloads, page content and keys SHALL NOT be stored.
4. A setting **Save conversations on this device** SHALL control this, on by default, with a short explanation. When off, nothing is written. **Clear saved conversations** SHALL delete every session and its derived data.
5. Deleting a session SHALL delete its turns and meta. Phase 1 and Phase 2 add the derived data that is deleted with it.
6. `privacy.html`, `PRIVACY.md` and the stored-data table SHALL describe the new storage, and say it never leaves the device except as in requirement 3.9.
7. Writes SHALL NOT block or slow the chat; a failed write SHALL show a short notice and the chat SHALL continue.

### 1. Model settings in the options page

The extension already has these settings on its options page (Language model, Web search and Decision model tabs, each with a Test button, keys in the encrypted vault). They cover this feature, so they stay as they are.

1. The options page SHALL be organized in top-level tabs. The existing settings (Language model, Web search, Decision model and Additional Settings, including Test buttons and the key vault) SHALL stay together, unchanged, in the **Settings** tab. This feature adds its views as further tabs (Sessions, Graph, and later RelateDB and Session view). The tab bar SHALL stay hidden while only one tab exists. The **Close** button stays at the top of the page, and a tab can be opened by URL hash (for example `options.html#graph`).
2. **Language model**: the feature SHALL use the chat provider, model, base URL and key already saved (Gemini, OpenAI, OpenAI-compatible). It SHALL add no provider list, model or key field of its own.
3. **Decision model**: the feature SHALL use the existing decision settings, and work without a decision model when none is selected. The ontology and learning path steps do not call it.
4. **Search**: the feature SHALL use the existing Web search settings. When search is off, a run SHALL NOT send any search request. The ontology and learning path steps do not search.
5. The existing Test buttons SHALL remain the way to check a provider (success, latency, or the provider's error text). A saved key SHALL NOT be shown again by this feature.
6. Keys SHALL stay in the existing AES-GCM-256 vault with a non-extractable key. Keys SHALL NOT be written to `chrome.storage.sync`, logs, error messages or exported files.
7. A run SHALL stop before any request with a message that names the missing setting when the language model has no key (or, for an OpenAI-compatible endpoint, no base URL).

### 2. Permissions and network

1. The manifest SHALL keep its current permissions and host permissions. This feature adds no permission. (`storage` is already declared; IndexedDB and OPFS need none.)
2. Extension pages SHALL keep the existing content security policy. This feature SHALL NOT load or run remote code. Phase 2 MAY add `'wasm-unsafe-eval'` to `script-src` for the bundled WebAssembly engine, and nothing else.
3. Model, decision and search calls SHALL go directly from the extension to the chosen provider. This feature SHALL NOT use a server of its own.
4. If a provider request is refused (network, permission or HTTP error), the options page SHALL show which provider is affected and the provider's error text.

### 3. Reading sessions from IndexedDB

1. The options page SHALL have a **Sessions** list that shows every stored session with its title (or first user message), number of turns and last-updated time, newest first. The list SHALL show an "ontology ready" marker for sessions that have one.
2. The user SHALL be able to select a session. The selected session is the **active session** for the Graph section.
3. The **Session reader** SHALL return, for a session id, an ordered list of messages `{ sender: 'user' | 'assistant', text }`, built from the stored turns in turn order. Empty turns SHALL be skipped. The reader SHALL be the only code that knows the IndexedDB layout, so the core receives the `SessionSources` shape (chat only; other inputs stay empty).
4. The reader SHALL read with read-only transactions. Reading SHALL NOT modify, reorder or delete conversation records.
5. The text sent to a model SHALL be limited to the character budget of the ontology step, keeping the newest part. A longer session SHALL be cut and the run notes SHALL say so.
6. A session with too little text (the "short" rule in the ontology step) SHALL show the core's message and SHALL NOT call a model.
7. The sessions list SHALL refresh when the user returns to the options page or when a session changes, so a conversation held after the page was opened is included in the next run. A run SHALL read the session at the moment **Update** is pressed.
8. A session id that does not exist (deleted in the meantime) SHALL show "Session not found" and SHALL NOT start a run.
9. The first time a run is started with a given provider, the page SHALL say that the session's conversation is sent to that provider (and to the decision and search providers when those are on), and ask for one confirmation per provider.

### 4. Building the ontology and learning path

1. **Update** SHALL run two steps in order: the ontology step, then the learning path step, both through the darshan_kgraph core and the extension's runtime. The rules live only in the core.
2. The ontology rules SHALL be: the model proposes and code verifies; session topics must occur in the session text; general topics are kept only when related to a session topic; relations are `session` or `general`. They are written down in `docs/kgraph.mdx` of this repository (task in `tasks.md`).
3. Rebuilds SHALL add and modify only. Limits SHALL be 30 topics and 150 relations per session.
4. A failure in the ontology step SHALL stop the run and offer **Retry** from that step. A failure in the learning path step SHALL keep the ontology and offer **Retry the learning path**.
5. A run SHALL show progress by step and SHALL be cancellable. A cancelled or failed step writes nothing.
6. A run SHALL execute in the options page, which stays alive for the run. The page SHALL say that closing it cancels the run. The service worker SHALL NOT run it. The options page is opened from the side panel (the existing gear button) and keeps its **Close** button at the top of the page.
7. After each run the page SHALL show tokens per step (language model and decision model, with call counts), and say "not reported" when a provider returns no usage. It SHALL NOT estimate.
8. The learning path step SHALL read the conversation only when the option "learning path also reads the chat" is ticked.

### 5. Visualization in the options page

1. The options page SHALL have a **Graph** section for the active session, with a radio group **Ontology view** (default) and **Learning path view**. Ontology view is selected whenever the page opens and when the active session changes.
2. Ontology view SHALL show every topic and relation. Learning path view SHALL show topics that have a status and the relations on the path, drawn as "leads to" steps from prerequisite to dependent, with status colours (Covered green, Missed Prior red, Cover Next yellow) and a legend.
3. The graph SHALL be written in TypeScript with SVG, without a UI framework, and SHALL use registries: Layout (Rings, Force), Renderer (SVG), Interactive, Learning-path colours or Show shortcuts, origin and relation-type filters, status filters, zoom and **Expand**. A layout or renderer added to a registry SHALL appear in the options page without a change to the page. A Canvas renderer is not part of 3.0.0.
4. The layout SHALL be deterministic: the same record gives the same positions.
5. A side panel inside the Graph section SHALL have tabs **Details** (default), **Topics** and **Glossary**. Clicking a topic opens Details, which shows its definition, status, whether the learning path added it, and its relations with the evidence sentence.
6. With no learning path yet, the Learning path view SHALL offer **Generate learning path**. With no ontology yet, the Graph section SHALL offer **Analyze** for the active session.
7. The graph SHALL work with the keyboard (Enter focuses, Space selects, arrow keys move between related topics when Interactive is on), tell relation types apart without colour, and meet WCAG 2.1 AA contrast in every theme the extension offers.
8. All text that comes from a conversation or a model (labels, definitions, evidence, titles) SHALL be drawn as plain text, never as markup.
9. The saved view options (layout, renderer, features) SHALL persist in `chrome.storage.local`, and an id that is no longer registered SHALL fall back to the default.

### 6. Storing results

1. The ontology record, usage and (if included) study questions SHALL be stored in `session_meta` of the `darshan_sessions` database, keyed by session id: `darshan_kgraph_ontology:<sessionId>`, `darshan_kgraph_usage:<sessionId>`. Settings and view options SHALL live in `chrome.storage.local`. Nothing SHALL be stored in `chrome.storage.sync`.
2. Later changes to the database layout SHALL be versioned IndexedDB upgrades that leave existing stores and records unchanged.
3. The stored ontology SHALL be a valid `OntologyRecord` (`version: 1`). Loading a record that fails validation SHALL show the reason and SHALL NOT replace the saved one.
4. Deleting a session SHALL also delete its ontology, usage and questions. A run that finishes after its session was deleted SHALL be dropped. A run that finishes after the user selected another session SHALL be saved under its own session and SHALL NOT appear under the newly selected one.
5. The options page SHALL offer **Export** of the active session's `OntologyRecord` as JSON, and **Import** of such a file (at most 2 MB). Import SHALL validate the record, require a matching session id or let the user choose the target session, and merge with the core's merge (nothing removed). The exported file SHALL contain no keys and no conversation text beyond what the record already holds.
6. The record format SHALL stay compatible with the source project's `OntologyRecord`, so a record can move between the two products; only the storage key differs.

### 7. Optional features

1. **Suggest questions** (study questions for the selected topics, with reading links) SHALL be included in 3.0.0, using the core modules and the rules in `docs/kgraph.mdx`. **Annotate** was removed in 3.0.0 (see `.kiro/specs/darshan-kgraph-study-trim/requirements.md`); records that carry topic `details` from earlier builds still validate.
   - Since 4.0.0, Suggest questions chooses its topics: the top 80% by `cProbeScore`, at most 8 (see `docs/kgraph-centrality.mdx`); topics are no longer picked. At most three questions per topic, each with an optional answer hint. A run replaces the earlier questions of the session; a topic's reading links are replaced only when the run finds new ones for it only. The study set is stored under `darshan_kgraph_study:<sessionId>` and deleted with the session.
   - Reading links are added when a web search provider is set up in Settings and the model asks for them: the questions are written first, and only the topics listed in the model's optional `search` answer are searched, once each, after a one-time confirmation per search provider. No web page text is given to the model. At most two `https` links per topic are kept (see `.kiro/specs/questions-search-on-request/bugfix.md`).
   - It sends the model only the chosen topics, with their graph scores, in TOON (requirement 11.8), and follows the run rules of requirement 4 (one run at a time, saved under its own session, dropped after delete, cancel writes nothing, tokens per step).
2. RelateDB and `darshan_kgraph_query` are NOT part of Phase 1. They are specified in Phase 2 (requirements 10 to 13).

### 8. Code structure and reuse

1. The core SHALL be written in this repository under `extension/darshan_kgraph/` as a single implementation of the ontology and learning path rules. The extension SHALL NOT keep a second copy of those rules.
2. The core SHALL own its types (`TypedQuestion`, `TypedAnswer`, `TokenUsage` equivalents) and SHALL NOT import from the extension's chat, provider or sidebar code.
3. The extension SHALL provide its own runtime factory (the `KgraphRuntime` contract) built from its settings (requirement 1) and its own Session reader (requirement 3). The core SHALL need no change to accept them.
4. The options page stays plain TypeScript. The graph part SHALL be vanilla TypeScript with SVG.
5. Model prompts SHALL stay as Markdown files in a prompts folder (`extension/darshan_kgraph/prompts/`), bundled as text by the build.
6. TypeScript `strict` SHALL be on. Unit tests SHALL be hermetic: no network, and fakes for IndexedDB and `chrome.*` APIs. They SHALL run in `npm test`.
7. **Naming.** Every name the feature owns that contains `kgraph` SHALL use the prefix `darshan_kgraph`: the module folder, IndexedDB keys (`darshan_kgraph_ontology:<sessionId>`, `darshan_kgraph_usage:<sessionId>`, `darshan_kgraph_study:<sessionId>`), `chrome.storage.local` keys (for example `darshan_kgraph_view_layout`, `darshan_kgraph_view_renderer`) and tool or message names.

### 9. Non-functional

1. The options page SHALL draw a session of 30 topics and 150 relations in under 1 second on a typical laptop.
2. Phase 1 SHALL NOT ship the RelateDB WebAssembly engine, so the package stays small. Phase 2 adds it, loaded only when first needed (requirement 10.5).
3. Error messages SHALL name the cause (missing key, refused request, provider error text, invalid record, session not found) and SHALL NOT include keys or full conversation text.
4. README and docs SHALL avoid exact counts of providers, tools or tests; approximate wording is fine.
5. `privacy.html`, `PRIVACY.md`, `terms.html` and `TERMS.md` SHALL be updated whenever a stored item or data flow is added, and the smoke test SHALL keep passing.

## Phase 2

Phase 2 uses RelateDB (`@relate/relate-wasm`) and adds no embeddings: no vectors are computed, stored, sent or compared, and there is no embedding model setting.

### 10. RelateDB mirror

1. The extension SHALL mirror the active session's saved ontology into an in-memory openCypher property graph with: `(:Term)`, the typed relations (`REQUIRES`, `USES`, `IS_A`, `PART_OF`, `CAUSES`, `CONTRASTS_WITH`, `RELATED_TO`), `LEADS_TO` for every relation on the learning path, and `(:Source)`.
2. The saved `OntologyRecord` SHALL remain the source of truth. The mirror SHALL be re-seeded when the active session changes and after each ontology, learning path or annotation run. A run that finishes after a session switch SHALL be saved under its own session and SHALL NOT change the mirror of the new one.
3. Each statement SHALL be self-contained: variables do not persist across statements, every relationship insert re-binds its ends with `MATCH`, relationship names come from a fixed map, and values are always parameters.
4. A WebAssembly trap (`WebAssembly.RuntimeError`) SHALL be detected, and the mirror SHALL be rebuilt and re-seeded from the record. A trap SHALL NOT lose or change the saved record.
5. The engine SHALL be loaded with a dynamic `import()` on first use, never when the options page or the service worker starts. The wasm file SHALL be bundled in the extension package; it SHALL NOT be fetched from a remote host.
6. The mirror SHALL be hosted by whichever extension page needs it (the side panel for the tools, the options page for the Graph section), each with its own in-memory copy seeded from the saved record in IndexedDB. It SHALL NOT live in the service worker, and the tools SHALL work with the options page closed.
7. Engine errors arrive in the result envelope and do not throw. The mirror SHALL surface them as errors with the engine's text.

### 11. Query and summary tools

1. The extension SHALL expose a read-only tool `darshan_kgraph_query` that runs openCypher over the mirror schema for the active session. Write clauses SHALL be refused after a scan that ignores strings and comments, and any query the engine reports as writing SHALL be rolled back and refused.
2. Results SHALL be returned as TOON (`rows[N]{columns}:` then one comma-separated line per row); errors SHALL be returned as `{ error }`.
3. The extension SHALL expose `darshan_kgraph_ontology_summary`: the summary of the active session's ontology (main topic, discussed topics, covered, missed prior and next topics, general-knowledge topics, the learning path, key relations), returned as TOON.
4. The tools SHALL be offered through the extension's existing tool registry (`tools.ts`, `buildAgentTools()` and `executeRouted()`), which keeps the per-tab pause and approval rules. In the side panel, "the active session" for the tools is the side panel's current chat session. The tools read the saved record straight from IndexedDB and SHALL NOT depend on the options page being open. They SHALL be offered only while the current chat session has a saved ontology, so they do not take tool slots otherwise.
5. When the extension's assistant builds its system prompt for a session that has an ontology, it MAY append a "Session Ontology Context" block built from the summary, in TOON, with the directive to test missed prerequisites before advancing and to use next topics for closing questions. This SHALL be a setting, on by default.
6. The tools SHALL return an explicit "no ontology for this session" result when the session has none, and SHALL NOT invent content.
7. Neither tool SHALL send conversation text to any model.
8. **TOON for model input.** Structured data that darshan_kgraph hands to a language model SHALL be TOON (Token-Oriented Object Notation): tool results, the Session Ontology Context block, the ontology given to the learning path step and the known topics given to the ontology step. Prompts SHALL say that the data is TOON. Errors returned to the model stay `{ error }`. The conversation itself stays plain text between `<<<` and `>>>`.

### 12. Archive of deleted sessions

1. When a session that has an ontology is deleted, the extension SHALL first write its ontology and session profile (requirement 13.1) to an archive: a RelateDB store in the extension's origin-private file system, `opfs://darshan_kgraph_v1`.
2. Archived sessions SHALL never be restored, and SHALL NOT appear in the Sessions list of requirement 3.1. They are used by past-session search (requirement 13) when Session search is on, and by the Session view (requirement 14), which always shows them.
3. **Store schema**: a hidden `(:Session {sessionId, title, writtenAt, topWords, record})` node per session (`record` is the ontology JSON, validated when read), `(:Term)-[:IN_SESSION]->(:Session)`, the typed relations and `LEADS_TO` steps, all tagged with `sessionId`. There SHALL be no embedding fields.
4. **Worker**: RelateDB opens OPFS only in a dedicated worker, created by the extension page that needs it (the options page or the side panel). The worker SHALL handle one request at a time, start only when there is work (reads and prunes skip it when the store folder does not exist), and be closed and terminated 5 seconds after the last call, or at once after a timeout.
5. **Other tabs**: the store is held exclusively. A "locked" result SHALL be retried a few times, a few seconds apart. If another tab keeps it, the session SHALL be deleted anyway and a notice SHALL say it was not archived.
6. **Order on delete**: mark the session as deleted (late saves are dropped), read its ontology and profile, complete the archive write, and only then remove its records. A failed archive write SHALL NOT block deletion; a notice SHALL say the session was not archived.
7. **Size**: the store is written only on delete, except that Update and Re-evaluate clusters set `cCluster` on archived sessions (since 4.0.0). When a prune leaves it empty, its folder SHALL be deleted. The extension SHALL NOT delete a non-empty store automatically to rebuild it.
8. **Retention**: a setting SHALL remove archived sessions older than a chosen number of days (default 30) when the user runs "Clear memory" in the extension (in this extension: "Clear saved conversations", which first archives every session that has an ontology), and SHALL NOT remove anything else. A **Delete archive** button on the Archive tab deletes the whole store on explicit request.
9. **Export**: **Download** SHALL save `darshan_kgraph_relatedb_<YYYY-MM-DD>.cypher` with every archived session (live sessions are not exported). The file is UTF-8 text with `//` header lines (app, format `darshan-kgraph-relatedb v1`, date, session count), then one literal-only Cypher statement per line ending with `;` (no parameters; strings escaped; finite numbers, booleans, null, lists, maps). Loading it into an empty Relate and reading it back SHALL give the same sessions, profiles and ontologies. The button SHALL be disabled while there is nothing to export or an export runs, and a read failure SHALL show the reason and download nothing.
10. **Import** SHALL accept such a file (at most 2 MB) and merge it into the archive, all or nothing. The whole file SHALL be rejected, with a message that names the problem, for: a size over the limit, invalid UTF-8, a missing header, a statement that fails when the script runs in an empty isolated in-memory Relate (the message gives the statement number and the engine error), no sessions or more than 200, an invalid profile or ontology (the message gives the session id), duplicate session ids, or a node that is not a `:Session` or `:Term` of a listed session.
11. *(Changed in PR 16, see `.kiro/specs/session-root-address/requirements.md` point 7: a session the archive already holds, by root address and session id, is kept as it is and the imported copy is discarded; only new sessions are written. The original text follows.)* Import SHALL write validated sessions through the normal archive writer. A new id is added with the import time as its archive time; an existing id is merged with the core's ontology merge (nothing removed); an invalid merge keeps the existing session. Relate has no transactions, so previous copies SHALL be saved in a hidden `:ImportJournal` node first and restored at once on an error. An import cut off by a timeout or a closed browser SHALL be undone the next time the archive opens. An import SHALL time out after 120 seconds.
12. After an import the page SHALL list each session with its result: added, merged, unchanged or kept.
13. The options page SHALL have a **RelateDB** area (the **Archive** tab) with **Export** and **Import** tabs and the number of archived sessions. Counting SHALL NOT start the worker when the store folder does not exist. The area SHALL close with ✕, Escape or a click outside when shown as a popup (it is a tab in 3.0.0, so this does not apply).
14. Import SHALL reject the source project's `.cypher` files with the missing-header message.

### 13. Session profiles and past-session search (no embeddings)

1. At the end of each build (and also when the learning path step fails after the ontology was rebuilt) the extension SHALL save a **session profile** under `darshan_kgraph_profile:<sessionId>`: the session id, title, write time, and the top 25 words, most frequent first, after folding and removing stop words. Ontology topic labels count three times, definitions and the conversation (the newest part, up to 40,000 characters) once. A profile SHALL NOT contain a vector, an embedding model id or any embedding field.
2. Profiles SHALL be compared with Jaccard similarity on the word sets. A session matches when its score is at least the threshold (default `0.5`). At most 5 matches are returned. There SHALL be no cosine method and no choice of method.
3. The extension SHALL expose a read-only tool `darshan_kgraph_search_past_sessions`. It compares the active session's profile (saved, or computed from the saved ontology; an optional `query` puts its words first) with the profiles of other sessions. A live session with an ontology but no profile is compared using a profile computed from its ontology. The tool SHALL be offered only while another session exists to compare with, and its result SHALL be TOON (requirement 11.8).
4. **Live sessions** (IndexedDB) SHALL always be searched. **Archived sessions** SHALL be searched only when Session search is on. When it is off, the result SHALL carry `note: 'user prefers not to use old conversations'`.
5. For up to 5 matches only, the result SHALL load the graph: title, live or archived, score, shared words, write time, the learning path summary, up to 15 topics (status, definition) and up to 12 relations. The result SHALL be capped at about 12 KB.
6. The options page SHALL have **Session search options** with: Session search on/off (off by default) and the threshold (0 to 1). There SHALL be no embeddings switch and no method selector. The settings SHALL be saved in `chrome.storage.local` under the `darshan_kgraph_past_` prefix (`darshan_kgraph_past_enabled`, `darshan_kgraph_past_threshold`).
7. Clearing a session ontology and deleting a session SHALL remove its profile. (3.0.0 has no separate "clear ontology" action; deleting the session removes the ontology and the profile together.)
8. Phase 2 SHALL NOT add an "Embedding model" setting, an embedding request, or any code path that sends text for embedding.

## Phase 3

Phase 3 needs the session profiles and the archive from Phase 2, and uses no embeddings: similarity is Jaccard on top words only.

### 14. Session view

**Entry**

1. The options page SHALL have a **Session view** entry that opens a large popup or a full-page section. It SHALL close with ✕ or Escape (when a popup). In 3.0.0 it is a full-page tab, between Graph and Archive.

**All-sessions screen**

2. The layout SHALL be about three quarters graph on the left and one quarter details panel on the right, and one column on narrow screens.
3. There SHALL be one node per session:
   - live sessions from IndexedDB, including ones with an ontology but no profile yet (their profile is computed from the saved ontology for this view); live sessions with neither an ontology nor a profile are not shown, and the view says how many;
   - archived sessions from the archive, always shown here, whatever the Session search setting.
4. Node size SHALL follow the session's topic count. Live sessions are solid, archived sessions are dashed, and the active session is marked.
5. Two sessions SHALL be linked when the Jaccard similarity of their profiles is at least the **link threshold**. Each link SHALL be labelled with its score. There SHALL be no cosine option and no embedding data in this view.
6. A **link threshold slider** (0 to 1, step 0.05) SHALL start at the Session search threshold (requirement 13.6). It changes only this view and SHALL NOT be saved.
7. The view SHALL offer **Layout** (Rings or Force), **Renderer**, zoom and **Expand**, using the same registered engines and parts as the ontology graph (requirement 5.3). Expand fills the popup; Exit or Escape returns, and selection, filters and zoom are kept.
8. A single click SHALL show the session in the details panel: title, live or archived, written time, topic count, top words, and its linked sessions with score and shared words. The panel SHALL NOT show an embedding model or any embedding field.
9. A double click, or the panel's **Open session** button, SHALL open the session screen.
10. IF the archive cannot be read (locked by another tab, no OPFS, a timeout), THEN live sessions SHALL still be shown, with a notice that names the reason.
11. At most 200 sessions SHALL be shown: the active session first, then live sessions, then the newest archived ones. The view SHALL say when sessions were left out.
12. The graph SHALL work with the keyboard (Enter focuses, Space selects, arrow keys move between linked sessions), tell live from archived without colour (solid versus dashed), and meet the contrast rule of requirement 5.7. Text from sessions (titles, words) SHALL be drawn as plain text.

**Session screen (read-only)**

13. The session screen SHALL use the same layout. The left side shows the session's ontology graph with the **Ontology view / Learning path view** switch (the learning path only when the session has one), Layout, Renderer and zoom. The right side is a minimal panel with tabs **Details**, **Topics** and **Glossary**, as in requirement 5.5.
14. There SHALL be no Analyze, Update, Annotate, Suggest questions or Generate learning path actions on this screen, and the view SHALL NOT modify or delete any session, archive or profile, except that **Re-evaluate clusters** on the all-sessions screen (since 4.0.0) sets the cluster number (`cCluster`) on profiles and archived sessions.
15. **← All sessions** SHALL return to the all-sessions screen.
16. Live sessions SHALL load from IndexedDB and archived ones from the archive. A session that cannot be loaded SHALL show a message that names the reason, and the all-sessions screen SHALL stay usable. An archived record SHALL be validated before it is drawn.
17. The all-sessions screen SHALL draw 200 nodes in under 2 seconds on a typical laptop.

## Out of scope

- Capturing web pages or selections as sessions.
- A cloud account, sync across devices, or any server run by the project.
- Embeddings, cosine similarity and an embedding model setting, in any phase.
- Editing sessions from the Session view, and restoring archived sessions (Phase 3 is read-only).
- Importing the source project's encrypted settings or keys, or its `.cypher` archive files.
- A Canvas renderer, an offscreen document, and a React-based graph.
- Firefox and Safari builds.

## Decisions

These answers settle the open questions of the source text.

| Question | Decision |
| --- | --- |
| How the extension gets the core | Written in this repository (`extension/darshan_kgraph/`), one implementation, no package or copy. |
| Extension IndexedDB layout | None existed. Phase 0 creates `darshan_sessions` with `session_turns` and `session_meta`. |
| Existing vault and providers | Reused as they are: `crypto.ts`, `storage.ts`, the Settings tab with its Test buttons. No new model settings and no `darshan_kgraph_provider` or `darshan_kgraph_model` keys. |
| Options page layout | Top-level tabs. Existing settings stay untouched in the Settings tab; new views are new tabs. |
| Where runs execute | Options page only. Closing it cancels the run. Opened from the side panel, with a Close button at the top. The options page is for settings, runs and visualization; the query tools and the mirror do not need it. |
| UI framework | None. Vanilla TypeScript and SVG; Canvas is later. |
| Annotate and Suggest questions | Suggest questions shipped in 3.0.0 with reading links always on; Annotate was removed (see `.kiro/specs/darshan-kgraph-study-trim/requirements.md`). |
| Store listing | Privacy text and the data-use disclosure for the Chrome Web Store need review wording (docs task). |
| Tool exposure | Existing registry in `tools.ts`. |
| Source project's `.cypher` files | Not imported. |
| OPFS in a dedicated worker | Assumed to work from any page of the extension origin (side panel or options page); a spike task verifies it before the archive work. |
| Permissions | Current permissions kept. No optional host permissions. |

## Risks

- The ontology and learning path rules are written for the source project's `docs/kgraph.mdx`, which is not in this repository. Task 3.1 writes that document from the rules in this spec; the prompts and verification code follow it.
- `@relate/relate-wasm` needs `'wasm-unsafe-eval'` in the extension page CSP. This is the only CSP change and is limited to Phase 2.
- Saving conversations is new stored data and on by default. Privacy documents and the store disclosure must change in the same pull request as Phase 0.
