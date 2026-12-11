# Web Darshan

A local Chrome extension that finds what you didn't know to ask. It turns your AI chats into a knowledge graph, surfaces your **unknown unknowns**, and writes **first-principles questions** that make you think. It also runs WebMCP tools on the active page.

## Use case

from the **Nāsadīya Sūkta (the Hymn of Creation), Rigveda**. in Sanskrit (Devanagari):

इ॒यं विसृ॑ष्टि॒र्यत॑ आब॒भूव॒ यदि॑ वा द॒धे यदि॑ वा॒ न ।
यो अ॒स्याध्य॑क्षः पर॒मे व्यो॑म॒न्त्सो अ॒ङ्ग वे॑द॒ यदि॑ वा॒ न वेद॑ ॥७॥

Translation:

"Whence all creation had its origin,
the creator, whether he fashioned it or whether he did not,
the creator, who surveys it all from highest heaven,
**he knows — or maybe even he does not know.**  "

...maybe even he does not know - isnt the same line can be voiced when we embark to learn new topic.

You learn a lot in a chat with a model, but only about what you thought to ask. The gaps you can't see (a hidden assumption, a failure mode nobody mentioned, a competing model) stay hidden, and a quiz that asks you to recall definitions won't find them.

Web Darshan builds a graph of each saved chat and uses its relationships to do two things:

- **Find the unknown unknowns.** An unknown unknown is a topic you would not think to ask about, joined to something you did cover. Each comes with a one-sentence "why you might not notice it": a hidden root assumption, an unmentioned failure mode or boundary condition, or a contrasting model. The model proposes them and code checks each one (new, joined to a covered topic, with a reason); an optional decision model rates them too. Zero is preferred to filler.
- **Ask from first principles.** The study questions test the core idea, its prerequisites and the assumptions underneath, never the recall of a definition: apply it, compare two cases, predict what happens, find the flaw. Where a topic sits in the graph decides what its questions stress: a bridge between ideas gets "how do they interact", a hub gets variants and failure cases, a leaf gets an exact constraint. Every question has an answer hint, and an unknown unknown gets a short diagnostic question so you can confirm it is a real gap.

The relationships that matter:

- **Typed relations** between topics (requires, uses, is a, part of, causes, contrasts with, related to), so you see how the ideas of a conversation connect.
- **Statuses and an ordered path:** each topic is Covered, Missed prior, Cover next or an Unknown unknown, joined by "leads to" steps that say what to learn first.
- **Importance:** how central a topic is in the graph (`cProbeScore`) decides which topics get the most questions and how large they are drawn.
- **Similar sessions:** shared words and clusters link sessions, so past conversations can be found again.

Alongside this, Web Darshan lists a page's WebMCP tools (`document.modelContext`), runs them through the model you choose with an approval prompt before anything that changes the page, and saves your chats on your device.

## How it uses Relate

- **Mode:** the extension embeds [Relate](https://www.npmjs.com/package/@relate/relate-wasm), an openCypher graph engine compiled to WebAssembly, and uses two of its modes: **in memory** (`new RelateDb()`) in the side panel for a query mirror (`extension/darshan_kgraph/relate/mirror.ts`), and **a directory** in the browser's origin-private file system (`RelateDb.open("opfs://darshan_kgraph_v1")`, opened only in a dedicated worker, `extension/darshan_kgraph/archive/worker.ts`) for the archive of deleted sessions. The engine offers no single-file mode.
- **Why this mode:** the mirror is a disposable, read-only copy of the current session's ontology, rebuilt from the saved record, so memory is enough. The archive has to survive restarts and be exportable, so it lives in OPFS. Live sessions stay in IndexedDB: the OPFS store is locked as a whole (only one tab, side panel or worker can hold it at a time), so the side panel saving a turn after every message and the options page writing during Update would wait on each other, and Relate has no transactions, which IndexedDB gives each write. The archive uses an `:ImportJournal` for its one multi-step write.
- **What the graph models:** `(:Term)` nodes (topics, with status, origin and the centralities `cDegree`, `cCloseness`, `cBetweenness`, `cProbeScore`), typed relation edges between them, `[:LEADS_TO {step}]` path steps, and in the archive `(:Session)` nodes (title, root address, top words, the saved ontology) joined to their topics by `[:IN_SESSION]`.

## Where the data lives

The live stores are in your Chrome profile on your machine, not in this repository. The repository ships sample data instead: [`darshan.rl`](darshan.rl), a Relate single-file database, and [`darshan_kgraph_relatedb_2026-12-10.cypher`](darshan_kgraph_relatedb_2026-12-10.cypher), the same data as text. Where the extension keeps its own data:

- **Archive of deleted sessions:** OPFS store `darshan_kgraph_v1` (under `relate/darshan_kgraph_v1/` in the extension's origin-private file system). **Archive → Download** writes it out as `darshan_kgraph_relatedb_<YYYY-MM-DD>.cypher`.
- **Saved conversations, ontologies, learning paths, study questions, gists and profiles:** IndexedDB database `darshan_sessions`.
- **Settings and encrypted API keys:** `chrome.storage.local`.
- **Query mirror:** memory only, never written to disk.

The options page **Memory** tab shows the size of each store and can delete them.

## Try the sample data

The same four study sessions are included in two forms. Both need no API key.

**1. Query the Relate database file.** Install the [Relate CLI](https://relatedb.ai/docs/get-started/install), then run from the repository root:

```bat
relate query "MATCH (n:Term) RETURN count(n) AS topics;" --database darshan.rl
relate query "MATCH (t:Term) RETURN properties(t) AS p LIMIT 1;" --database darshan.rl
relate query "MATCH (n:Term) RETURN n.label AS label, n.status AS status, n.cDegree AS cDegree, n.cCloseness AS cCloseness, n.cBetweenness AS cBetweenness, n.cProbeScore AS cProbeScore ORDER BY n.cProbeScore DESC LIMIT 10;" --database darshan.rl
```

More example queries, grouped by what they show (importance, status, relationships and others), are in [docs/kgraph-queries.mdx](docs/kgraph-queries.mdx).

**2. Upload the `.cypher` export into the extension.** Open the options page, then **Archive → Import**, and choose `darshan_kgraph_relatedb_2026-12-10.cypher`. The four sessions are added to the archive (a session the archive already holds is kept as it is) and appear in the **Session view** as archived sessions. This is the same file that **Archive → Export** writes.

**3. Rebuild the database file from the text export:**

```bat
relate query --database darshan.rl < darshan_kgraph_relatedb_2026-12-10.cypher
```

*(If your `relate` CLI rejects leading `//` comment lines, strip them first on Windows with `findstr /v /b "//" darshan_kgraph_relatedb_2026-12-10.cypher | relate query --database darshan.rl`.)*

## Setup and run

Needs Google Chrome 116+ and Node.js 18+ (22.18+ for `npm test`). To chat, add an API key for Gemini, OpenAI or an OpenAI-compatible service.

```bash
git clone https://github.com/AmritSDutta/web_darshan.git
cd web_darshan
npm install
npm run build
npm start
```

In Chrome: `chrome://extensions` → **Developer mode** → **Load unpacked** → select the `extension/` folder. Pin it and open the side panel.

- **API key (judges and users):** no key is bundled; bring your own. Open the options page (gear icon) → **Settings** → **Language model**, pick Google Gemini (default model `gemini-3.8-flash`), OpenAI (`gpt-6-luna`) or any OpenAI-compatible endpoint, paste the key, press **Test Connection**, then **Save**. Save stays off until a test passes.
- **Provider and model:** any provider the extension supports works: Google Gemini, OpenAI or an OpenAI-compatible endpoint. A fast model suits chat, and a high-reasoning model gives better graphs, learning paths, study questions and gists. Chat and those steps use the one model selected in Settings, so switch the model there before pressing **Update** (and back for quick chat).
- **First result:** open [http://localhost:8000](http://localhost:8000) (the playground, started by `npm start`) and the side panel lists its tools.
- **Graph:** set a provider on the options page (gear icon, see [Configure providers](#configure-providers)), chat for a few turns, then **Sessions** → select the session → **Update**. The **Graph** tab draws it.
- **After editing `extension/`:** run `npm run build`, then click **Reload** on the extension card. A banner on the options page or side panel means the scripts were not rebuilt.

The repository also contains a small local playground site. The playground/localhost-site includes a WebMCP polyfill, so the extension can be tested without relying on browser-native WebMCP support.

## Features

- Chrome Manifest V3 side panel with a one-line summary of the selected providers (full details on hover); all settings live on the options page
- Lora serif font for a distinctive extension UI
- Top-right theme picker with six vibrant palettes: 🌈 Aurora (default vibrant dark), 🌊 Ocean Teal, 🌸 Sunset Cyberpunk, ☀️ Vibrant Light, 🖤 Classic Dark, and 👻 Haunted
- Live "⚡ Test Connection" latency probe to verify provider endpoints and credentials instantly
- Collapsible WebMCP tools & manual execution accordion with live tool count badge
- Full chat-like conversation window with user bubbles, assistant response cards, in-stream collapsible tool activity cards, and docked input
- Real-time token usage reporting on agent replies, displaying compact provider/model pills (full name on hover), directional counts (`↑ Y/↓ Z`), and cached token pills (`♻️ X`, showing `♻️ X cached` on hover)
- Safe Markdown rendering for assistant replies via `markdown-it` token-to-DOM walking (`html: false`, zero `innerHTML`)
- Built-in page reading (`builtin_read_page`) via `chrome.scripting.executeScript` with chunked pagination
- Highlighting of related passages on the visible part of the page (`builtin_read_visible` + `builtin_highlight`), drawn with the CSS Custom Highlight API so the page DOM is not changed. A setting (Options, "Highlight related content") picks AI-free matching of the words you type on this device (default) or the AI model
- Built-in dictionary (`builtin_define_word` via `api.dictionaryapi.dev`) and calculator (`builtin_calculate` via `api.mathjs.org`), requiring no key
- Web search integration (Tavily keyless/keyed, Firecrawl search/scrape, TinyFish search/fetch) with per-turn budgets and an egress approval guard for external URLs
- Typed decision models (`builtin_decide` via Jev, Gemini, or OpenAI Decisions API)
- Tabbed Settings page (`Language model`, `Web search`, `Decision model`) with contextual provider panels and live status badges
- In-page Shadow DOM visibility banner and per-tab **⏸ / ▶** Pause/Resume toggle in the side panel header to block page reading and page tools on demand
- AES-GCM-256 encrypted credential storage via Web Cryptography API and a non-extractable IndexedDB key
- Manual tool execution with JSON arguments and collapsible tool output
- A copy button (**⧉**) under every assistant reply, which copies the reply's text to the clipboard
- Switching provider mid-chat: the new model can read the earlier turns of the chat with `builtin_read_chat_history` (kept in memory only)
- Model settings are saved only after a successful **Test Connection** (a provider set to None needs no test); any edit needs a new test
- Text providers:
  - Google Gemini
  - OpenAI
  - Any OpenAI-compatible endpoint
- An approval prompt before the model runs a tool that can change the page; tools marked read-only run instantly
- Tools from the page's own origin by default, with an opt-in for tools from other origins
- Session ontology and learning path (3.0.0), all on the options page and all on this device:
  - **Saved conversations**: the side panel saves each finished turn per session in IndexedDB (a setting turns this off; "Clear saved conversations" removes them)
  - **Sessions** tab: pick a saved session and press **Update** to build its ontology (topics and typed relations; the model proposes, code verifies) and its learning path (Covered, Missed prior, Cover next and ordered "leads to" steps), with Cancel, Retry and a one-time confirmation per provider
  - **Graph** tab: Ontology and Learning path views, Rings and Force layouts, filters, zoom and Expand inside the graph, relation names on hover, Details, Topics, Glossary and Questions panels, and a compact token line (`↑` in, `↓` out)
  - **Suggest questions**: study questions with hints for the topics that matter most in the graph (chosen by their place in it, no picking needed), with reading links when web search is set up
  - **Side panel tools** for the current chat session: an ontology summary, a read-only openCypher query over an in-memory RelateDB mirror, and past-session search (Jaccard on top words, no embeddings), all answering in TOON
  - **Archive** tab: deleted sessions keep their ontology in a RelateDB store in the browser's origin-private file system, with a Cypher Download and an all-or-nothing Import
  - **Site grouping**: each session remembers the root address of its page (for example `https://en.wikipedia.org`, never the full address); the Sessions tab lists the sessions of the site you are on first
  - **Memory** tab: shows how much each store holds (saved conversations, miscellaneous, `chrome.storage.session` and the archive) and the total; a size the browser does not report exactly is marked as an estimate, and one it cannot read is shown as not available. Its button **Delete all conversations and memory**, which works only after its tickbox is selected, deletes every saved conversation with its ontology, learning path, token usage, study questions, gist and profile, the whole archive of deleted sessions (no copy is kept first, unlike "Clear saved conversations"), the list of recently active tabs and the chat in an open side panel. It keeps the API keys, the key that decrypts them, every setting and the pause state of each tab.
  - **Session view** tab: a graph of all live and archived sessions linked by word overlap and coloured by session cluster (Louvain, updated after each Update; **Re-evaluate clusters** regroups from scratch), and a read-only screen for each one
- **Help** tab (last on the options page): short how-to topics with a search box (case and accents ignored, every word must match, matches marked); the full guide is [`UserManual.md`](UserManual.md)
- **Persona** (Settings, Additional Settings): Technologist (default), General or Student. Every prompt except the decision model's lives in `extension/prompts/`, starts with the persona's lines and carries the month and year, not the exact date
- Local playground with sample tools such as `get_page_info`, `append_note`, `set_theme`, `increment_counter`, and `search_catalog`

## Build and run

- `npm install` installs `markdown-it` (runtime) and `esbuild`, `typescript`, `chrome-types`, and `@types/markdown-it` (dev).
- `npm run build` bundles the TypeScript entrypoints in `extension/` into `extension/dist/`. Run it after changing files in `extension/` and reload the extension in `chrome://extensions`.
- On Windows, Chrome locks `extension/dist/injected.js` and `extension/dist/content.js` while the unpacked extension is loaded. Remove/reload the extension (or quit Chrome) before rebuilding; `npm test` builds first, so it fails with `Access is denied` if the files are locked.
- `npm run typecheck` runs `tsc --noEmit` over `extension/**/*.ts` using the `chrome-types` definitions.
- `npm start` starts the static playground server (`npm run dev` is an alias).
- `npm test` builds the bundles, then runs the suites in `tests/` with `node --experimental-strip-types` so they can import the TypeScript sources directly.

The server listens on `127.0.0.1` port `8000` by default, so only this machine can reach it. Set `PORT` to use another port:

```bash
PORT=8080 npm start
```

On PowerShell, use:

```powershell
$env:PORT = 8080
npm start
```

Then open the matching `http://localhost:<port>` URL in Chrome.

To offer the playground to other devices on your network, set `HOST` as well, for example `HOST=0.0.0.0`. On PowerShell, use `$env:HOST = "0.0.0.0"` before `npm start`.

## Configure providers

Open the extension side panel and choose **Settings**, or open the extension's options page from `chrome://extensions`. Configure the provider settings you need, save them, and select the provider from the side panel.

| Provider | Required configuration | Default |
| --- | --- | --- |
| Google Gemini | Gemini API key | `gemini-3.8-flash` |
| OpenAI | API key, optional base URL and model | `https://api.openai.com/v1`, `gpt-6-luna` |
| OpenAI-compatible | Base URL, API key if required, and model | No base URL by default, model `gpt-6-luna` |

Provider keys are encrypted with AES-GCM-256 via the Web Cryptography API using a non-extractable master key stored in IndexedDB before saving to Chrome's `chrome.storage.local`. Each key is sent only to the endpoint configured for its provider, which must use `https`, or `http` on localhost (universally enforced across all request and storage boundaries). Do not use this extension to store keys on a shared or untrusted Chrome profile.

## Test the playground

Keep the extension loaded and browse to the playground at `http://localhost:8000`. The page registers sample tools through `document.modelContext`. The side panel should list them automatically; if it does not, reload the extension and refresh the page.

You can then:

1. Run a tool directly from the discovered-tools interface.
2. Send a text request through the configured provider. When the model wants to run a tool that can change the page, allow or decline it in the side panel first.
3. Watch the playground's Activity panel to confirm tool calls and results.

The playground polyfill is intended for local testing. Pages that provide native WebMCP can also be inspected when the browser exposes `document.modelContext`; browser-native WebMCP availability depends on the Chrome version and enabled browser features.

## Test the extension

Run the automated suite first:

```bash
npm test
```

This runs the suites in `tests/` under Node (importing the TypeScript sources via `--experimental-strip-types`), covering base-URL enforcement, tool-metadata capping, `expectReadOnly` enforcement in the injected runtime (`dist/injected.js`), guarded-execution safety, AES-GCM encryption, provider mappings, and the WebMCP polyfill, plus the built-in tools, routing, budgets, UI guards, highlighting, and the high-level smoke checks in `tests/smoke.test.mjs` (manifest invariants and a full Gemini and OpenAI-compatible chat turn). The tests are hermetic: no network, browser, or credentials. Keep the set minimal: one high-level test per flow or invariant, and extend an existing test before adding a new one. Then run these manual checks with the extension loaded, the playground open at `http://localhost:8000`, and a provider key.

| # | Do | Pass when |
| --- | --- | --- |
| 1 | Open the side panel on the playground tab | Six tools are listed with origin `http://localhost:8000`, and `get_page_info` and `list_notes` show “read-only” |
| 2 | Select `increment_counter`, edit the JSON, and click **Execute Tool** | A result appears, with no prompt |
| 3 | Ask: “what is on this page?” | You get an answer, with no approval prompt if it used a read-only tool |
| 4 | Ask: “append a note saying hello”, then click **Deny** | No note is added, and the side panel's log says the call was declined |
| 5 | Ask the same again, then click **Allow once** | The note appears on the page |
| 6 | Ask again, click **Always allow from this origin**, then ask once more | The second call runs without a prompt; after you switch tabs and come back, it asks again |
| 7 | Tick and untick **Include tools from other origins** | The list refreshes without an error. It stays the same, because the playground has no cross-origin iframes |
| 8 | Open the playground in a second tab, switch tabs, and send “append a note” right away | No note is added in the other tab: you get an error that the tool list belongs to another tab, or a fresh list first |
| 9 | In Settings, enter `http://example.com/v1` as a provider's base URL and save | It is rejected with a message, while `http://localhost:11434` saves |
| 10 | Inspect the side panel (right-click, **Inspect**), the options page, and the service worker (link on the extension card in `chrome://extensions`) | No errors and no “Refused to” lines in any of the three consoles |
| 11 | Paste the snippet below into the playground page's console, reopen the side panel, and reload the page afterwards | The forged text shows as plain text. No alert, no image |
| 12 | On `chrome://serviceworker-internals`, stop the extension's service worker, then use the side panel | Everything still works |

The snippet for row 11 forges a tool list that carries HTML:

```js
const orig = window.postMessage.bind(window);
window.postMessage = (d, t) =>
  orig(d?.direction === "from-page" ? { ...d, tools: [], url: "<img src=x onerror=alert(1)><b>phish</b>" } : d, t);
```

## Security and trust model

The extension can read and act on every page, so it is worth knowing what it does with that access.

- **What leaves the browser.** Your prompts, the conversation, the page's tool names, descriptions and schemas, and tool results are sent to the selected provider. Prompt suggestions always use Gemini.
- **Tool calls made by the model.** A tool the page marks as read-only runs immediately provided the target frame independently verifies its genuine annotations; any other tool waits in the side panel with its origin, name, and full scrollable arguments until you allow or decline it. **Always allow from this origin** covers that origin until you switch tabs, and origin freshness is verified in real time. To turn the prompts off, untick **Ask before running tools that can change the page** in Settings. Running a tool by hand with **Execute Tool** never prompts.
- **Where tools come from.** By default only tools from the page's own origin are listed. Tools in iframes on other origins appear after you tick **Include tools from other origins**, and that choice is remembered. Cross-origin executions are refused unless this toggle is on.
- **Permissions.** HTTPS and loopback host access, `scripting` and `webNavigation` are what make discovery work in any frame of any HTTPS or loopback page and drive the toolbar badge. The extension does not ask for access to your browsing history.
- **Sensitive sites.** Do not use Web Darshan on sensitive sites, such as online banking, payment, brokerage or other financial sites, or sensitive government, federal or sovereign sites (for example tax, identity, health-record, defence or classified portals). Content from a page you use it on can be sent to the AI and web services you selected. On such sites, close the side panel or press Pause for the tab.
- **Keys.** Encrypted at rest using AES-GCM-256 via the Web Cryptography API with a non-extractable master key in IndexedDB before storing in `chrome.storage.local`, and sent only to the endpoint configured for their provider.

Tool annotations are written by the page. The prompt protects you from injected content on an honest site. A page that mislabels a tool can still change its own content, which it can do with or without this extension. The full findings matrix, including the accepted risks, is on the [Security & Trust Model](/docs/security) documentation page and asserted by `tests/security_remediation.test.mjs`.

## Troubleshooting

- **The side panel shows no tools:** Confirm the active tab is the playground or another page that exposes `document.modelContext`, then refresh the page. On extension changes, click **Reload** on the extension card in `chrome://extensions`.
- **Tools from an iframe are missing:** Tick **Include tools from other origins** in the side panel.
- **A request stops with "The tool list belongs to another tab":** You switched tabs while the model was working. Send the request again.
- **A provider shows the red “✕” (not configured) badge:** Open Settings, select the provider, enter the required API key or endpoint, and click **💾 Save** (or verify first with **⚡ Test Connection**).
- **The playground cannot be opened:** Confirm the server is running and that you are using the port shown in the terminal. Set `PORT` if port 8000 is already in use.
- **The playground cannot be opened from another device:** The server accepts connections from this machine only. Start it with `HOST=0.0.0.0` to share it.

## Distribute to other machines

The source lives in `extension/` and the generated bundle in `extension/dist/`; run `npm run build` before packaging or loading. For distribution, zip the contents of `extension/` so that `manifest.json` is at the top level of the zip. Other machines need Chrome 116 or newer.

### Load it unpacked

Use this to try the extension on a few machines you control.

1. Copy the repository, or zip only the `extension/` directory, to the other machine.
2. Put the folder somewhere permanent. If you move or rename it later, Chrome loses the extension and you have to load it again.
3. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `extension/` folder.

Keep in mind:

- Recent Chrome versions show a “developer mode extensions” warning at startup while unpacked extensions are installed.
- Settings and API keys belong to the Chrome profile and the extension ID on that machine, so they must be entered again. The folder itself contains no keys.
- The playground is optional. Without it, use any page that exposes `document.modelContext`. With it, that machine also needs Node.js to run `npm start`.

### Publish to the Chrome Web Store

Use this to give the extension to people who should not enable Developer mode.

1. Build the zip with `npm run package`. It writes `dist/webmcp-darshan-v<version>.zip` with `manifest.json` at the top level. (Or let GitHub build it, see below.)
2. Register at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole), which charges a one-time registration fee, and upload the zip as a new item.
3. Complete the listing and the privacy practices, including the reason the extension needs access to all sites, then submit it for review.

### Release zip from GitHub

Pushing a tag that starts with `v` runs `.github/workflows/release.yml`. It checks that the tag (for example `v2.0.1`) equals `version` in `extension/manifest.json` and `package.json`, runs `npm run typecheck` and `npm test`, builds the zip with `npm run package`, and attaches it to the GitHub Release for that tag. If you created the release on GitHub first, the zip is added to it; otherwise the workflow creates the release with generated notes. A failing check publishes nothing.

To cut a release (the maintainer does this by hand; for 3.0.0 see the checklist in `.kiro/specs/darshan-kgraph/tasks.md`, PR 14):

1. Raise `version` in both `extension/manifest.json` and `package.json`.
2. Merge the change to `main`.
3. Tag the merge commit and push the tag:

   ```bash
   git tag v2.1.0 && git push origin v2.1.0
   ```
   if build fails:

   ```bash
   git tag -d v2.1.0 && git push origin :refs/tags/v2.1.0
   git pull && git tag v2.1.0 && git push origin v2.1.0
   ```

The workflow uses only GitHub's built-in token with the `contents: write` permission. It needs no secrets or personal access tokens.

**If GitHub Actions is disabled** for the repository (or the organization blocks it), pushing the tag still works but nothing runs: no checks, no zip, and no GitHub Release is created, and nothing reports a failure. Build the zip yourself instead:

```bash
npm test && npm run package    # writes dist/webmcp-darshan-v<version>.zip
```

Then upload that zip to the Chrome Web Store, and, if you want a GitHub Release, create one for the tag on GitHub and attach the zip by hand. Re-enabling Actions does not replay earlier tags; push a new tag, or delete and re-push the old one, to run the workflow.

After review, people install it from the store. For an update, raise `version` in `extension/manifest.json`, upload the new zip, and submit it again.

### Managed machines

To roll the extension out across an organisation, pack it with **Pack extension** on `chrome://extensions`. Keep the `.pem` file it creates, because later versions must be packed with the same key. Host the `.crx` file with an update manifest, then deploy it with Chrome's `ExtensionInstallForcelist` policy. See [Distribute your extension](https://developer.chrome.com/docs/extensions/how-to/distribute) in Chrome's documentation.

## Documentation

Comprehensive project documentation is built with docs7 in the `docs/` directory. The session ontology, learning path, archive and Session view are described in [`docs/kgraph.mdx`](docs/kgraph.mdx).

To run the documentation preview server:

```bash
npx docs7 dev docs
```

Or using npm:

```bash
npm run docs:dev
```

## Repository layout

```text
docs/          docs7 documentation site (MDX pages, diagrams, configuration)
extension/     Chrome MV3 extension source and icons
extension/darshan_kgraph/  Session ontology, learning path, graph view, RelateDB mirror, archive and Session view
public/        Playground HTML, CSS, JavaScript, and WebMCP polyfill
server.js      Dependency-free static playground server
darshan.rl                                  Sample Relate database (single file) to query with the Relate CLI
darshan_kgraph_relatedb_2026-12-10.cypher  Sample archive export the same data as text, for Archive → Import
package.json   npm scripts and project metadata
```

## License, terms and privacy

Web Darshan is proprietary software, licensed for personal use only. See [`LICENSE`](LICENSE), the [Terms of Service](extension/terms.html), and the [Privacy Policy](extension/privacy.html) (full public copies in [`TERMS.md`](TERMS.md) and [`PRIVACY.md`](PRIVACY.md)). Bundled open-source packages are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). Questions and licensing requests: <https://github.com/AmritSDutta/webmcp_darshan/issues>.

## Project background

This project is inspired by [WebMCP - Model Context Tool Inspector](https://github.com/beaufortfrancois/model-context-tool-inspector), rebuilt to run unpacked on current Chrome and support multiple text providers.

## Built with and AI use

- **Relate:** the WebAssembly build ([`@relate/relate-wasm`](https://www.npmjs.com/package/@relate/relate-wasm)), in memory in the side panel and as a directory store in the browser's origin-private file system (opened in a dedicated worker); openCypher queries with parameters; Cypher export and import; the Relate CLI for the sample database `darshan.rl`.
- **Third-party libraries:** `markdown-it` (runtime); `esbuild`, `typescript` and `chrome-types` (build and typecheck); `fake-indexeddb` and `linkedom` (tests). Licenses of the bundled packages are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **AI models at run time:** Google Gemini, OpenAI or any OpenAI-compatible endpoint, chosen and keyed by the user.
- **AI tools used to build it:** agent harnesses, including Kiro, AGY and Command Code, among others. [AGENTS.md](AGENTS.md) is the guide the coding agents follow, and `.kiro/` holds the Kiro specs and steering. The maintainer remains responsible for the result, including its originality and license compliance.

## Kiro

Kiro workspace context lives in `.kiro/steering/`. These files only point to sections of `AGENTS.md`, which remains the single source of truth.

## Notice

> [!WARNING]
> **Sensitive sites.** Do not use Web Darshan on sensitive sites, such as online banking, payment, brokerage or other financial sites, or sensitive government, federal or sovereign sites (for example tax, identity, health-record, defence or classified portals). Content from a page you use it on can be sent to the AI and web services you selected. On such sites, close the side panel or press Pause for the tab.

New to the extension? Read the [User Manual](UserManual.md), a plain-language guide for everyone. The options page also has a searchable **Help** tab.
