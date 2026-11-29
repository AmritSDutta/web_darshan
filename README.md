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

The server listens on port `8000` by default. Set `PORT` to use another port:

```bash
PORT=8080 npm start
```

On PowerShell, use:

```powershell
$env:PORT = 8080
npm start
```

Then open the matching `http://localhost:<port>` URL in Chrome.

## Configure providers

Open the extension side panel and choose **Settings**, or open the extension's options page from `chrome://extensions`. Configure the provider settings you need, save them, and select the provider from the side panel.

| Provider | Required configuration | Default |
| --- | --- | --- |
| Google Gemini | Gemini API key | `gemini-2.5-flash` |
| OpenAI | API key, optional base URL and model | `https://api.openai.com/v1`, `gpt-4o-mini` |
| Anthropic | API key and model | `claude-sonnet-4-5` |
| Ollama | Running local Ollama server and model | `http://127.0.0.1:11434`, `llama3.1` |
| OpenAI-compatible | Base URL, API key if required, and model | No base URL by default |

Provider keys are stored in Chrome's `chrome.storage.local` on the current machine and are sent only to the provider selected for a request. Do not use this extension to store keys on a shared or untrusted Chrome profile.

### Gemini Live voice

Voice always uses Gemini Live, even when a different text provider is selected. Configure a Gemini API key, choose a Live model and voice in Settings, then start voice from the side panel. The first Live session may open a small window so Chrome can grant microphone permission.

Available voices include `Puck`, `Charon`, `Kore`, `Fenrir`, `Aoede`, `Leda`, `Orus`, and `Zephyr`.

## Test the playground

Keep the extension loaded and browse to the playground at `http://localhost:8000`. The page registers sample tools through `document.modelContext`. The side panel should list them automatically; if it does not, reload the extension and refresh the page.

You can then:

1. Run a tool directly from the discovered-tools interface.
2. Send a text request through the configured provider.
3. Start Gemini Live voice and ask it to inspect or modify the playground.
4. Watch the playground's Activity panel to confirm tool calls and results.

The playground polyfill is intended for local testing. Pages that provide native WebMCP can also be inspected when the browser exposes `document.modelContext`; browser-native WebMCP availability depends on the Chrome version and enabled browser features.

## Troubleshooting

- **The side panel shows no tools:** Confirm the active tab is the playground or another page that exposes `document.modelContext`, then refresh the page. On extension changes, click **Reload** on the extension card in `chrome://extensions`.
- **A provider is marked “not configured”:** Open Settings, select the provider, enter the required API key or endpoint, and save.
- **Ollama requests fail:** Start Ollama, verify the configured base URL, and make sure the selected model is available locally.
- **Voice does not start:** Configure a Gemini API key, allow microphone access, and check that the selected Gemini Live model is available to your account.
- **The playground cannot be opened:** Confirm the server is running and that you are using the port shown in the terminal. Set `PORT` if port 8000 is already in use.

## Repository layout

```text
extension/     Chrome MV3 extension source and icons
public/        Playground HTML, CSS, JavaScript, and WebMCP polyfill
server.js      Dependency-free static playground server
package.json   npm scripts and project metadata
```

## Project background

This project is inspired by [WebMCP - Model Context Tool Inspector](https://github.com/beaufortfrancois/model-context-tool-inspector), rebuilt to run unpacked on current Chrome and support multiple text providers plus Gemini Live voice.
