# Privacy Policy

**Effective:** December 8, 2026 · **Contact:** <https://github.com/AmritSDutta/webmcp_darshan/issues>

This file is the public copy of [`extension/privacy.html`](extension/privacy.html), which ships with the extension. Keep the two in step.

## In short

- Web Darshan has no servers. The Maintainer collects, receives and stores nothing about you.
- What you type, and the page content and tool results the Extension reads, go from your browser to the AI and web services that you choose. Those services act under their own rules, on your own accounts and keys.
- Your settings, encrypted keys, saved conversations, session ontologies and the archive of deleted sessions stay on your device. Uninstalling the Extension removes them.
- **Memory tab.** The **Memory** tab of the options page shows how much each store holds (saved conversations, miscellaneous, `chrome.storage.session` and the archive) and the total; a size the browser does not report exactly is marked as an estimate, and one it cannot read is shown as not available. Its button **Delete all conversations and memory**, which works only after its tickbox is selected, deletes every saved conversation with its ontology, learning path, token usage, study questions, gist and profile, the whole archive of deleted sessions (no copy is kept first, unlike "Clear saved conversations"), the list of recently active tabs and the chat in an open side panel. It keeps the API keys, the key that decrypts them, every setting and the pause state of each tab.
- **Sensitive sites.** Do not use Web Darshan on sensitive sites, such as online banking, payment, brokerage or other financial sites, or sensitive government, federal or sovereign sites (for example tax, identity, health-record, defence or classified portals). Content from a page you use it on can be sent to the AI and web services you selected. On such sites, close the side panel or press Pause for the tab.
- This policy is part of the [Terms of Service](TERMS.md). By installing or using the Extension you agree to both.

## 1. Who and what this covers

- **The Extension** or **the Software** means Web Darshan, in any form (a store install, a GitHub Release, a source checkout, or an unpacked folder), including the local playground.
- **The Maintainer** means Amrit Shankar Dutta, who publishes the Software and is named in the `LICENSE` file.
- **You** means the person who installs or uses the Extension.

## 2. What the Maintainer collects

Nothing. The Extension has no server of its own, no accounts, no analytics, no telemetry, no advertising, no crash reporting and no cloud sync. Nothing is stored in `chrome.storage.sync`. The Maintainer does not receive, collect, store, sell or share anything you enter, any page you use the Extension on, any key, or anything you do. The Maintainer keeps no logs of use and does not know who uses the Extension.

## 3. What the Extension does with pages and prompts

- **Tool discovery.** On `https` pages and on `localhost` and loopback addresses, it runs a script in the page (every frame) to discover the tools that the page registers through `document.modelContext`. That script makes no network request. It passes the tool names, descriptions, input schemas, hints and frame origins to the side panel on your device.
- **Chat.** When you send a message, the Extension sends your message, your recent chat for the active tab, the page's tool list, and tool results to the language model you selected. It runs a tool when the model calls it. A tool that can change a page asks you first. A tool that the page itself marks read-only runs without asking, and the Extension cannot verify that mark.
- **Page reading.** When the model asks, the Extension reads the visible text or other text of the page you are on, and sends it to your language model. Highlight can run locally with no AI call (the default mode) or through the model.
- **Web tools.** When web search is on, the model can search the web or fetch a page through the provider you selected, and the query or address goes to that provider. A fetch of an address that is not the current page and that you did not type asks you first.
- **Decision tool.** If you select a decision provider, the question and the context the model passes go to that provider.
- **Dictionary and calculator.** The model can look up an English word or evaluate an expression with no key. The word or expression goes to the services in section 4.
- **Check tools and connection tests.** These send the page's tool list, or a short test message, to the provider you selected.
- **Notice bar and toolbar badge.** The Extension shows a notice bar at the top of a page when it can see that tab, and a tool count on the toolbar icon. A page can hide the bar, so the bar is a courtesy and not a guarantee.
- The Extension does not read keystrokes, form fields or passwords on its own, and does not change the content or style of the pages you inspect, apart from the notice bar and any passages you ask it to highlight. Tools that a page registers can change that page when you approve them.

## 4. What leaves your device

| Data | Recipient | When |
| --- | --- | --- |
| Your message, recent chat, page text read for the model, the page's tool list and tool results | The language model provider you selected | Each time you send a message or run Check tools |
| Search queries, fetched addresses, tool arguments and results | The web search or fetch provider you selected | When the model uses a web tool |
| Question and context for a decision | The decision provider you selected | When the decision tool runs |
| The earlier turns of the current chat (your messages and the assistant's replies, as shown in the side panel) | The language model provider you selected | After you switch provider in the middle of a chat, when the new model asks for them (`builtin_read_chat_history`). Kept in memory only and cleared with the chat |
| A word | `api.dictionaryapi.dev` | When the model looks a word up. No key |
| Math expressions the model wrote | `api.mathjs.org` | When the model calculates. No key |
| Your API key | The provider that the key belongs to, in the request header only | With each request to that provider |
| A saved session's conversation (newest part, up to the size limit) and its existing ontology | The language model provider you selected | When you press Update (or Retry), or Gist, on the Sessions tab, after a one-time confirmation per provider |
| The topics the extension chooses by their place in the graph (names, definitions, statuses, four scores of how connected each one is, their relations) | The language model provider you selected | When you press Suggest questions |
| The labels of proposed unknown-unknown topics, the topics they are linked to, the session's main topic and one sentence on each | The decision provider you selected (Settings, Decision model) | When the learning path step runs and a decision model is set up, in one request for all proposed unknown unknowns (at most 6), to check that they belong to the session. No conversation text |
| A short search query for each chosen topic the language model asks reading for | The web search provider you selected | When you press Suggest questions, a web search provider is set up and the model asks for reading on that topic, after a one-time confirmation per provider |
| A summary of the current chat session's ontology, and results of the read-only ontology tools | The language model provider you selected | With each message, when the chat session has an ontology (the summary can be turned off in Settings) |
| For up to 5 similar sessions: their titles, sites (root addresses), dates, shared words and part of their ontology | The language model provider you selected | When the model searches past sessions. A title is the start of that session's first prompt |
| A request for the Lora font files (no key, prompt or page data) | Google Fonts | When an Extension page is displayed |

Nothing else is sent anywhere. The Maintainer is not a recipient of any of it.

### Services the Extension can contact

| Service | Host | Used for |
| --- | --- | --- |
| Google Gemini | `generativelanguage.googleapis.com` | Language model, decision model |
| OpenAI | `api.openai.com` | Language model, decision model |
| OpenAI-compatible endpoint | The HTTPS address you enter (or loopback HTTP such as `http://localhost:11434`) | Language model |
| Tavily | `api.tavily.com` | Web search (its key is optional) |
| Firecrawl | `api.firecrawl.dev` | Web search, page fetch |
| TinyFish | `api.search.tinyfish.ai`, `api.fetch.tinyfish.ai` | Web search, page fetch |
| Jev, by TypeSafe | `api.typesafe.ai` | Decision model |
| Free Dictionary API | `api.dictionaryapi.dev` | Word meanings |
| math.js | `api.mathjs.org` | Calculations |
| Google Fonts | `fonts.googleapis.com`, `fonts.gstatic.com` | Lora typeface for Extension pages |

A service is used only if you select it (and enter its key where one is needed), except the dictionary, the calculator and Google Fonts. The model can use the dictionary and calculator whenever a word or a calculation comes up, and Google Fonts loads whenever an Extension page is displayed. The Extension enforces HTTPS (or loopback HTTP) for every base URL with `assertSecureBaseUrl()`, so keys do not travel in cleartext.

## 5. What is stored on your device

| Item | How it is stored | How to delete it |
| --- | --- | --- |
| API keys (Gemini, OpenAI, custom endpoint, Tavily, Firecrawl, TinyFish, Jev) | Encrypted with AES-GCM-256 in `chrome.storage.local`. The encryption key is non-extractable and kept in the browser's IndexedDB (`webmcp_darshan_secure_vault`) | Clear the field and save on the Settings page, or remove the Extension |
| Settings and theme (providers, models, toggles, base URLs) | In `chrome.storage.local`, as plain values | Change them, or remove the Extension |
| Per-tab pause state | In `chrome.storage.session`, until the browser restarts | Un-pause the tab, close the browser, or remove the Extension |
| "Always allow from this origin" choices and the chat history sent to the model | In memory only, scoped to the active tab and cleared when you switch tabs or close the browser | Switch tabs or close the browser |
| Saved conversations (your prompts and the assistant's final replies, with a title, times and the root address of the page you chatted on, that is its scheme, host and port such as https://en.wikipedia.org, never the full address; no tool results, page content or keys) | In the browser's IndexedDB (`darshan_sessions`) on this device, when "Save conversations on this device" is on (the default). They are not sent anywhere by saving | Turn the setting off, use "Clear saved conversations" on the options page, or remove the Extension |
| Session ontologies and learning paths (topics, relations, definitions and sentences taken from a saved conversation, plus token counts), created only when you press Update on the Sessions tab | In the browser's IndexedDB (`darshan_sessions`) on this device. Pressing Update sends that session's conversation to the language model provider you selected, after a one-time confirmation per provider | Delete the session on the Sessions tab, use "Clear saved conversations", or remove the Extension |
| Session gists (about 100 words that the language model wrote from a saved conversation), created only when you press Gist on the Sessions tab | In the browser's IndexedDB (`darshan_sessions`) on this device, next to the session. Pressing Gist sends that session's conversation to the language model provider you selected, after a one-time confirmation per provider. The download button saves a Markdown file and the copy button puts the gist on the clipboard; neither sends anything | Delete the session on the Sessions tab, use "Clear saved conversations", or remove the Extension |
| Session ontology summary in chat requests (main topic, topic labels and statuses, learning path and key relations of the current chat session) | Not stored again. When the current chat session has an ontology and "Add the session ontology to the chat's instructions" is on (the default), it is added to the instructions sent to your chat provider with each message, and the two read-only ontology tools return parts of it to the same provider | Turn the setting off on the options page, or delete the session's ontology |
| Session profiles (for each saved session with an ontology: its title, the page's root address, the time, its 25 most frequent words and its session cluster number; no vectors or embeddings) | In the browser's IndexedDB (`darshan_sessions`), written at the end of each Update. When the side panel's model searches past sessions, the titles, sites (root addresses), dates, shared words and part of the ontology (topics, statuses, definitions, relations, learning path) of up to 5 similar sessions (those of the same session cluster when there is one) are returned to your chat provider; no other conversation text is sent, but a session's title is the start of its first prompt (up to 80 characters). Archived sessions are included only when "Session search" is on (off by default) | Delete the session, use "Clear saved conversations", or remove the Extension |
| Archive of deleted sessions (for each deleted session that had an ontology: its ontology, learning path, title, the page's root address, time and 25 most frequent words; not the conversation) | In the browser's origin-private file system, as a RelateDB store (`opfs://darshan_kgraph_v1`), written when you delete such a session or use "Clear saved conversations"; Update and "Re-evaluate clusters" also set the session cluster number on archived sessions. Used by past-session search only when "Session search" is on. "Download" on the Archive tab saves it as a `.cypher` file where you choose; Import reads a file you pick. Nothing is uploaded | "Delete archive" on the Archive tab; "Clear saved conversations" removes archived sessions older than the retention period (30 days by default); or remove the Extension |
| Study questions (questions with hints and reading links, for the topics chosen from the graph) | In the browser's IndexedDB (`darshan_sessions`), next to the session. Suggest questions sends the chosen topics' names, definitions, statuses and graph scores (not the conversation) to your language model provider. When a web search provider is set up in Settings and the language model asks for reading on a topic, reading links are added after the questions are written: only a short query about that topic is sent to that provider, after a one-time confirmation per provider, and no web page text is given to the model | Delete the session on the Sessions tab, use "Clear saved conversations", or remove the Extension |

Anyone who can use your browser profile or your computer can read what is stored in it. Removing the Extension removes its stored data, including the encryption vault.

## 6. Browser permissions

| Permission | What it is used for |
| --- | --- |
| `host_permissions`: `https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`, `http://[::1]/*` | Discover WebMCP tools declared by pages and frames at `document_start`, show the tool count on the toolbar badge, and run the page notice bar. Plain-HTTP sites other than loopback are not included |
| `activeTab` | Temporary access to the current tab after you invoke the Extension, so a page outside the host patterns can be inspected on request |
| `sidePanel` | Shows the inspector and chat in the browser's side panel |
| `webNavigation` | Lists the frames of a tab so the Extension can confirm each frame's origin before it runs a tool, and so a frame cannot change origin after you approve |
| `scripting` | Runs the tool discovery, page reading and highlight code in the pages you use the Extension on |
| `storage` | Keeps settings, theme, encrypted keys and per-tab pause state on your device |

The Extension does not ask for the `tabs`, `history`, `cookies` or `webRequest` permissions.

## 7. Providers you choose

When data reaches a provider, that provider is responsible for it under its own terms and privacy policy and your own account and key. The Maintainer does not control these services, is not a data fiduciary, controller or processor of the data they receive or of anything you process with the Software, and does not see or have access to it. Read their terms before you use them with private data. A provider may keep, log or use what you send, and may charge you for it. For a custom endpoint that you or a third party hosts, data goes directly to that address.

## 8. Sensitive pages and personal data

A page you use the Extension on can hold personal or confidential information, for example when you are logged in. Whatever you ask about, or let a tool read, can be sent to the providers you selected. You decide where to use the Extension. Do not use Web Darshan on sensitive sites, such as online banking, payment, brokerage or other financial sites, or sensitive government, federal or sovereign sites (for example tax, identity, health-record, defence or classified portals). Content from a page you use it on can be sent to the AI and web services you selected. On such sites, close the side panel or press Pause for the tab. Use **Pause** on a tab to stop the Extension reading it, and do not use it on pages or with data that you do not have the right to share with your providers. If you process other people's personal data, you are responsible for the duties that apply to you under the Digital Personal Data Protection Act, 2023 (India) and any other law that applies, as set out in the [Terms of Service](TERMS.md).

## 9. Limited Use (Chrome Web Store)

Data from pages and from you is used only to provide the user-facing features described in this policy. It is not sold. It is not used or transferred for personalised advertising, for credit or lending decisions, or to data brokers or other information resellers. No person at the Maintainer reads it, because the Maintainer never receives it. If the Software is published in the Chrome Web Store, its use of information received from Chrome APIs follows the store's Limited Use requirements.

## 10. Your choices

- Choose or remove any provider, and any key, on the Settings page.
- Turn web search, the decision tool and confirmation prompts on or off on the Settings page.
- Pause a tab so the Extension does not read it.
- Uninstall the Extension to remove everything it stored.

## 11. Children

The Extension is not for children. It does not knowingly collect personal information from anyone, and you must be at least 18 years old, or the age of majority where you live if that is higher, to use it.

## 12. Changes to this policy

This policy can change. The effective date above shows the current version. The current version is the one on the `main` branch at <https://github.com/AmritSDutta/webmcp_darshan/blob/main/PRIVACY.md>. If you keep using the Extension after a change, you accept the change. This policy is governed by the laws of India, with the courts at Kolkata, India as set out in the [Terms of Service](TERMS.md).

## 13. Contact

Questions or concerns about this policy: open an issue at <https://github.com/AmritSDutta/webmcp_darshan/issues>.
