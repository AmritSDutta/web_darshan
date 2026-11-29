# WebMCP Multi-Provider Inspector

Local Chrome extension that inspects `document.modelContext` tools, executes them, and drives them with multiple model providers. Gemini Live voice is included.

Inspired by [WebMCP - Model Context Tool Inspector](https://github.com/beaufortfrancois/model-context-tool-inspector), rebuilt to run unpacked on current Chrome and to support more than Gemini text.

## What you get

- Side panel that lists WebMCP tools on the active tab
- Manual tool execution with JSON arguments
- Text agents: Gemini, OpenAI, Anthropic, Ollama, OpenAI-compatible
- Gemini Live voice (mic in, speech out, tool calls)
- Playground page with a WebMCP polyfill so you can test without Chrome 155 flags

## Load the extension

1. Open `chrome://extensions`
2. Enable Developer mode
3. Click Load unpacked
4. Select the `extension/` directory
5. Pin the toolbar icon and open the side panel
6. Open Settings and paste provider keys

Keys stay in `chrome.storage.local`. They are sent only to the provider you use.

## Playground

```bash
npm start
```

Open http://localhost:8000. The page registers tools such as `get_page_info`, `append_note`, `set_theme`, `increment_counter`, and `search_catalog`.

Native Chrome WebMCP (`chrome://flags` → WebMCP for testing, Chrome 150+) also works. The content script talks to `document.modelContext` when the browser provides it.

## Voice

Voice always uses Gemini Live over the official Bidi WebSocket. Configure:

- Gemini API key
- Live model (default `gemini-2.5-flash-native-audio-preview-12-2025`)
- Voice name (Puck, Charon, Kore, Fenrir, Aoede, Leda, Orus, Zephyr)

The first Live session may open a small window to grant microphone access.

## Providers

| Provider | Text | Voice | Notes |
| --- | --- | --- | --- |
| Gemini | yes | Live | Google AI Studio key |
| OpenAI | yes | no | Optional custom base URL |
| Anthropic | yes | no | Uses Messages + tool_use |
| Ollama | yes | no | Default `http://127.0.0.1:11434` |
| OpenAI-compatible | yes | no | Groq, Together, vLLM, etc. |

## Layout

```text
extension/     Chrome MV3 extension
public/        Playground site and WebMCP polyfill
server.js      Static playground server
```
