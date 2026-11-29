import { toGeminiDeclarations } from "./schema.js";
import { cappedResult } from "./providers.js";

const DEFAULT_LIVE_MODEL = "gemini-2.5-flash-native-audio-preview-12-2025";

class AudioScheduler {
  constructor() {
    this.ctx = null;
    this.sources = new Set();
    this.nextStartTime = 0;
    this.onSpeaking = null;
  }

  ensureContext() {
    if (this.ctx && (this.ctx.state === "running" || this.ctx.state === "suspended")) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return this.ctx;
    }
    this.ctx = new AudioContext({ sampleRate: 24000 });
    return this.ctx;
  }

  play(bytes) {
    const ctx = this.ensureContext();
    if (this.sources.size === 0) this.onSpeaking?.(true);
    try {
      const dataInt16 = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
      const buffer = ctx.createBuffer(1, dataInt16.length, 24000);
      const channelData = buffer.getChannelData(0);
      for (let i = 0; i < dataInt16.length; i++) channelData[i] = dataInt16[i] / 32768.0;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const startTime = Math.max(ctx.currentTime, this.nextStartTime);
      source.start(startTime);
      this.nextStartTime = startTime + buffer.duration;
      this.sources.add(source);
      source.onended = () => {
        this.sources.delete(source);
        if (this.sources.size === 0) this.onSpeaking?.(false);
      };
    } catch (err) {
      console.error("Playback error:", err);
    }
  }

  clear() {
    this.sources.forEach((source) => {
      source.onended = null;
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
    });
    this.sources.clear();
    this.nextStartTime = 0;
    this.onSpeaking?.(false);
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        /* ignore */
      }
      this.ctx = null;
    }
  }
}

class MicCapture {
  constructor(logPrompt) {
    this.logPrompt = logPrompt;
    this.onAudioData = null;
    this.onListening = null;
    this.listeningTimeout = null;
    this._onMessage = (message) => {
      if (message.type === "audio-data") {
        this.onAudioData?.(message.data);
        this.onListening?.(true);
        if (this.listeningTimeout) clearTimeout(this.listeningTimeout);
        this.listeningTimeout = setTimeout(() => this.onListening?.(false), 220);
      } else if (message.type === "mic-error") {
        this.logPrompt(`Mic error: ${message.error}`);
      }
    };
  }

  async start() {
    await this.stop();
    const permissionStatus = await navigator.permissions.query({ name: "microphone" });
    if (permissionStatus.state !== "granted") {
      this.logPrompt("Microphone permission required. Opening a request window...");
      const url = chrome.runtime.getURL("mic-permission.html");
      const popup = await chrome.windows.create({
        url,
        type: "popup",
        width: 360,
        height: 260,
        focused: true,
        state: "normal",
      });
      await new Promise((resolve, reject) => {
        const onMessage = (message) => {
          if (message.type === "mic-permission-granted") done(resolve);
        };
        const onRemoved = (windowId) => {
          if (windowId !== popup.id) return;
          done(() => reject(new Error("Microphone permission was not granted.")));
        };
        const done = (settle) => {
          chrome.runtime.onMessage.removeListener(onMessage);
          chrome.windows.onRemoved.removeListener(onRemoved);
          settle();
        };
        chrome.runtime.onMessage.addListener(onMessage);
        chrome.windows.onRemoved.addListener(onRemoved);
      });
    }

    chrome.runtime.onMessage.addListener(this._onMessage);
    if (!(await chrome.offscreen.hasDocument())) {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["USER_MEDIA"],
        justification: "Capture microphone for Gemini Live voice",
      });
    }

    let attempts = 0;
    const sendStart = async () => {
      try {
        await chrome.runtime.sendMessage({ target: "offscreen", type: "start-mic" });
      } catch (error) {
        if (attempts++ < 10) {
          await new Promise((r) => setTimeout(r, 100));
          return sendStart();
        }
        throw error;
      }
    };
    await sendStart();
  }

  async stop() {
    chrome.runtime.onMessage.removeListener(this._onMessage);
    try {
      if (await chrome.offscreen.hasDocument()) {
        await chrome.runtime.sendMessage({ target: "offscreen", type: "stop-mic" }).catch(() => {});
        await chrome.offscreen.closeDocument().catch(() => {});
      }
    } catch {
      /* ignore */
    }
    if (this.listeningTimeout) clearTimeout(this.listeningTimeout);
    this.onListening?.(false);
  }
}

function decodeBase64(base64) {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
  return bytes;
}

function toolsHash(tools) {
  return JSON.stringify((tools || []).map((t) => [t.frameId, t.name, t.inputSchema]));
}

let liveSocket = null;
let audioScheduler = null;
let micCapture = null;
let lastStartParams = null;
let isReconnecting = false;
let updateToolsTimeout = null;
let lastToolsHash = null;
let toolCallInProgress = false;
let micButton = null;

export function initGeminiLive(params) {
  micButton = params.micBtn;
  micButton.onclick = async () => {
    const settings = await params.getSettings();
    if (!settings.geminiApiKey) {
      params.openSettings();
      params.logPrompt("Set a Gemini API key before starting Live voice.");
      return;
    }
    if (liveSocket) stopLive();
    else {
      lastStartParams = params;
      startLive(params);
    }
  };
}

export async function updateLiveTools() {
  if (!liveSocket || !lastStartParams) return;
  if (updateToolsTimeout) clearTimeout(updateToolsTimeout);
  updateToolsTimeout = setTimeout(async () => {
    if (toolCallInProgress) return;
    if (toolsHash(lastStartParams.getTools()) === lastToolsHash) return;
    lastStartParams.logPrompt("Tools updated. Reconnecting Gemini Live...");
    await startLive(lastStartParams);
  }, 250);
}

async function startLive(params) {
  const { micBtn, getTools, getSettings, executeTool, logPrompt, addToTrace } = params;
  const settings = await getSettings();
  lastToolsHash = toolsHash(getTools());

  if (!audioScheduler) {
    audioScheduler = new AudioScheduler();
    audioScheduler.onSpeaking = (speaking) => micBtn.classList.toggle("speaking", speaking);
  }
  if (!micCapture) {
    micCapture = new MicCapture(logPrompt);
    micCapture.onListening = (listening) => micBtn.classList.toggle("listening", listening);
  }
  if (!micBtn.classList.contains("active")) {
    try {
      await micCapture.start();
    } catch (error) {
      logPrompt(`Mic Error: ${error.message}`);
      return;
    }
    micBtn.classList.add("active");
    micBtn.querySelector(".mic-icon").classList.add("is-hidden");
    micBtn.querySelector(".stop-icon").classList.remove("is-hidden");
  }

  const model = settings.geminiLiveModel || DEFAULT_LIVE_MODEL;
  const voice = settings.geminiVoice || "Puck";
  const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(settings.geminiApiKey)}`;

  if (liveSocket) {
    isReconnecting = true;
    try {
      liveSocket.close();
    } catch {
      /* ignore */
    }
    liveSocket = null;
  }

  const socket = new WebSocket(url);
  liveSocket = socket;

  socket.onopen = () => {
    isReconnecting = false;
    const declarations = toGeminiDeclarations(getTools());
    socket.send(
      JSON.stringify({
        setup: {
          model: `models/${model}`,
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
            },
          },
          systemInstruction: {
            parts: [
              {
                text: "You are a voice assistant in a browser tab. Use WebMCP tools on the current page when needed. Keep spoken replies short.",
              },
            ],
          },
          tools: declarations.length ? [{ functionDeclarations: declarations }] : undefined,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
      })
    );
  };

  socket.onclose = (event) => {
    if (liveSocket === socket) liveSocket = null;
    if (!isReconnecting) {
      logPrompt(`Live session closed${event.reason ? `: ${event.reason}` : "."}`);
      stopLive();
    }
  };

  socket.onerror = () => {
    if (!isReconnecting) {
      logPrompt("Live session websocket error.");
      stopLive();
    }
  };

  socket.onmessage = async (event) => {
    let raw = event.data;
    if (raw instanceof Blob) raw = await raw.text();
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    addToTrace?.({ live: message });

    if (message.setupComplete || message.setup_complete) {
      logPrompt(`Live session connected (${model}, voice ${voice}).`);
      micCapture.onAudioData = (data) => {
        if (liveSocket === socket && socket.readyState === WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              realtimeInput: {
                audio: { mimeType: "audio/pcm;rate=16000", data },
              },
            })
          );
        }
      };
    }

    const serverContent = message.serverContent || message.server_content || {};
    const modelTurn = serverContent.modelTurn || {};
    const parts = modelTurn.parts || [];
    for (const part of parts) {
      const inline = part.inlineData || part.inline_data;
      if (inline?.data) audioScheduler.play(decodeBase64(inline.data));
      if (part.text) logPrompt(`AI result: ${part.text}`);
    }
    if (serverContent.inputTranscription?.text) {
      logPrompt(`User prompt: "${serverContent.inputTranscription.text}"`);
    }
    if (serverContent.outputTranscription?.text) {
      logPrompt(`AI speech: "${serverContent.outputTranscription.text}"`);
    }
    if (serverContent.interrupted) audioScheduler.clear();

    const functionCalls =
      message.toolCall?.functionCalls ||
      message.toolCall?.function_calls ||
      [];
    if (functionCalls.length) {
      toolCallInProgress = true;
      const responses = [];
      for (const fc of functionCalls) {
        const encoded = fc.name;
        const rest = String(encoded || "").replace(/^_/, "");
        const [framePart, ...nameParts] = rest.split("_");
        const frameId = parseInt(framePart, 10) || 0;
        const toolName = nameParts.join("_") || encoded;
        const inputArgs = fc.args || {};
        logPrompt(`AI calling tool "${toolName}" with ${JSON.stringify(inputArgs)}`);
        let response;
        try {
          const result = await executeTool(toolName, inputArgs, frameId);
          response = { result: result === undefined ? null : cappedResult(result) };
          logPrompt(`Tool "${toolName}" result: ${JSON.stringify(result)}`);
        } catch (error) {
          response = { error: error.message };
          logPrompt(`Error executing tool "${toolName}": ${error.message}`);
        }
        responses.push({ id: fc.id, name: fc.name, response });
      }
      toolCallInProgress = false;
      if (liveSocket === socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
      }
    }
  };
}

// Ends the voice session and releases the microphone. Safe to call when idle.
// The side panel calls it on unload so capture cannot outlive the panel.
export function stopLive() {
  const micBtn = micButton;
  if (!micBtn) return;
  if (updateToolsTimeout) {
    clearTimeout(updateToolsTimeout);
    updateToolsTimeout = null;
  }
  lastToolsHash = null;
  lastStartParams = null;
  isReconnecting = false;
  toolCallInProgress = false;
  if (liveSocket) {
    const socket = liveSocket;
    liveSocket = null;
    try {
      socket.close();
    } catch {
      /* ignore */
    }
  }
  if (micCapture) {
    // Called from pagehide, this may be the last code that runs before the
    // panel is destroyed, so nothing here may wait on a promise.
    try {
      chrome.offscreen.closeDocument().catch(() => {});
    } catch {
      /* ignore */
    }
    micCapture.stop();
    micCapture = null;
  }
  if (audioScheduler) {
    audioScheduler.clear();
    audioScheduler = null;
  }
  micBtn.classList.remove("active", "listening", "speaking");
  micBtn.querySelector(".mic-icon")?.classList.remove("is-hidden");
  micBtn.querySelector(".stop-icon")?.classList.add("is-hidden");
}
