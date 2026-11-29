# WebMCP Multi-Provider Inspector

WebMCP Multi-Provider Inspector is a local Chrome extension for discovering and running `document.modelContext` tools on the active page. It can execute tools manually, drive them through text models, and use Gemini Live for voice input and output.

The repository also contains a small local playground site. The playground includes a WebMCP polyfill, so the extension can be tested without relying on browser-native WebMCP support.

## Features

- Chrome Manifest V3 side panel that lists tools exposed by the active tab
- Manual tool execution with JSON arguments
- Text providers:
  - Google Gemini
  - OpenAI
  - Anthropic
  - Ollama
  - Any OpenAI-compatible endpoint
- Gemini Live voice interaction with microphone input, speech output, and tool calls
- An approval prompt before the model runs a tool that can change the page; tools marked read-only run instantly
- Tools from the page's own origin by default, with an opt-in for tools from other origins
- Local playground with sample tools such as `get_page_info`, `append_note`, `set_theme`, `increment_counter`, and `search_catalog`

## Prerequisites

- Google Chrome 116 or newer
- A modern Node.js installation if you want to run the local playground
- An API key for the provider you plan to use, except for local Ollama

The extension itself has no package dependencies. There is no compilation or bundling step.

## Install from source

1. Get this repository on your machine.
2. Start the playground server from the repository root:

   ```bash
   npm start
   ```

3. Open [http://localhost:8000](http://localhost:8000) in Chrome.
4. Open `chrome://extensions`.
5. Enable **Developer mode**.
6. Click **Load unpacked** and select this repository's `extension/` directory.
7. Pin the extension if desired, then open its side panel from the toolbar.

The playground page explains the same loading steps and exposes sample tools for testing.

## Build and run

This project is run directly from source:

- `npm start` starts the static playground server.
- `npm run dev` is an alias for `npm start`.
- `npm install` is not required because `package.json` has no dependencies.
- The Chrome extension is loaded directly from `extension/`; no generated extension package is produced.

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
| Google Gemini | Gemini API key | `gemini-2.5-flash` |
| OpenAI | API key, optional base URL and model | `https://api.openai.com/v1`, `gpt-4o-mini` |
| Anthropic | API key and model | `claude-sonnet-4-5` |
| Ollama | Running local Ollama server and model | `http://127.0.0.1:11434`, `llama3.1` |
| OpenAI-compatible | Base URL, API key if required, and model | No base URL by default |

Provider keys are stored in Chrome's `chrome.storage.local` on the current machine. Each key is sent only to the endpoint configured for its provider, which must use `https`, or `http` on localhost. Do not use this extension to store keys on a shared or untrusted Chrome profile.

### Gemini Live voice

Voice always uses Gemini Live, even when a different text provider is selected. Configure a Gemini API key, choose a Live model and voice in Settings, then start voice from the side panel. The first Live session may open a small window so Chrome can grant microphone permission.

Available voices include `Puck`, `Charon`, `Kore`, `Fenrir`, `Aoede`, `Leda`, `Orus`, and `Zephyr`.

## Test the playground

Keep the extension loaded and browse to the playground at `http://localhost:8000`. The page registers sample tools through `document.modelContext`. The side panel should list them automatically; if it does not, reload the extension and refresh the page.

You can then:

1. Run a tool directly from the discovered-tools interface.
2. Send a text request through the configured provider. When the model wants to run a tool that can change the page, allow or decline it in the side panel first.
3. Start Gemini Live voice and ask it to inspect or modify the playground.
4. Watch the playground's Activity panel to confirm tool calls and results.

The playground polyfill is intended for local testing. Pages that provide native WebMCP can also be inspected when the browser exposes `document.modelContext`; browser-native WebMCP availability depends on the Chrome version and enabled browser features.

## Test the extension

There is no automated test suite; these checks are manual. Run rows 1 to 6 after any change to the side panel, and the full table before you share a build. You need the extension loaded, the playground open at `http://localhost:8000`, and a provider key. Rows 13 and 14 also need a Gemini key.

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
| 13 | Click the microphone, allow access, and ask for the theme to be changed | The approval prompt appears, and allowing it changes the theme |
| 14 | While a voice session is connected, close the side panel | Your system's microphone-in-use indicator goes off within a few seconds. On Windows it is the microphone icon next to the clock |

The snippet for row 11 forges a tool list that carries HTML:

```js
const orig = window.postMessage.bind(window);
window.postMessage = (d, t) =>
  orig(d?.direction === "from-page" ? { ...d, tools: [], url: "<img src=x onerror=alert(1)><b>phish</b>" } : d, t);
```

**Known issue:** a voice session connects but does not answer, so row 13 fails until that is fixed. Details are in [VOICE_ISSUES.md](VOICE_ISSUES.md).

## Security and trust model

The extension can read and act on every page, so it is worth knowing what it does with that access.

- **What leaves the browser.** Your prompts, the conversation, the page's tool names, descriptions and schemas, and tool results are sent to the selected provider. Prompt suggestions and Live voice always use Gemini, whatever the text provider is.
- **Tool calls made by the model.** A tool the page marks as read-only runs immediately. Any other tool, including one with no annotations, waits in the side panel with its origin, name and arguments until you allow or decline it. **Always allow from this origin** covers that origin until you switch tabs. To turn the prompts off, untick **Ask before running tools that can change the page** in Settings. Running a tool by hand with **Execute Tool** never prompts.
- **Where tools come from.** By default only tools from the page's own origin are listed. Tools in iframes on other origins appear after you tick **Include tools from other origins**, and that choice is remembered.
- **Permissions.** `<all_urls>`, `scripting` and `webNavigation` are what make discovery work in any frame of any page and drive the toolbar badge. The extension does not ask for access to your browsing history.
- **Keys.** Stored in `chrome.storage.local`, unencrypted, and sent only to the endpoint configured for their provider.

Tool annotations are written by the page. The prompt protects you from injected content on an honest site. A page that mislabels a tool can still change its own content, which it can do with or without this extension. The full list of findings, including the accepted risks, is in [SECURITY_REVIEW.md](SECURITY_REVIEW.md).

## Troubleshooting

- **The side panel shows no tools:** Confirm the active tab is the playground or another page that exposes `document.modelContext`, then refresh the page. On extension changes, click **Reload** on the extension card in `chrome://extensions`.
- **Tools from an iframe are missing:** Tick **Include tools from other origins** in the side panel.
- **A request stops with "The tool list belongs to another tab":** You switched tabs while the model was working. Send the request again.
- **A provider is marked “not configured”:** Open Settings, select the provider, enter the required API key or endpoint, and save.
- **Ollama requests fail:** Start Ollama, verify the configured base URL, and make sure the selected model is available locally.
- **Voice does not start:** Configure a Gemini API key, allow microphone access, and check that the selected Gemini Live model is available to your account.
- **The playground cannot be opened:** Confirm the server is running and that you are using the port shown in the terminal. Set `PORT` if port 8000 is already in use.
- **The playground cannot be opened from another device:** The server accepts connections from this machine only. Start it with `HOST=0.0.0.0` to share it.

## Distribute to other machines

There is nothing to build: the `extension/` directory is the extension. Other machines need Chrome 116 or newer.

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

1. Zip the contents of `extension/`, so that `manifest.json` is at the top level of the zip.
2. Register at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole), which charges a one-time registration fee, and upload the zip as a new item.
3. Complete the listing and the privacy practices, including the reason the extension needs access to all sites, then submit it for review.

After review, people install it from the store. For an update, raise `version` in `extension/manifest.json`, upload the new zip, and submit it again.

### Managed machines

To roll the extension out across an organisation, pack it with **Pack extension** on `chrome://extensions`. Keep the `.pem` file it creates, because later versions must be packed with the same key. Host the `.crx` file with an update manifest, then deploy it with Chrome's `ExtensionInstallForcelist` policy. See [Distribute your extension](https://developer.chrome.com/docs/extensions/how-to/distribute) in Chrome's documentation.

## Documentation

Comprehensive project documentation is built with docs7 in the `docs/` directory.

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
public/        Playground HTML, CSS, JavaScript, and WebMCP polyfill
server.js      Dependency-free static playground server
package.json   npm scripts and project metadata
```

## Project background

This project is inspired by [WebMCP - Model Context Tool Inspector](https://github.com/beaufortfrancois/model-context-tool-inspector), rebuilt to run unpacked on current Chrome and support multiple text providers plus Gemini Live voice.
