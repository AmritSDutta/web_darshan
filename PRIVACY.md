# Privacy Policy for WebMCP Darshan

**Effective Date:** November 30, 2026  
**Last Updated:** November 30, 2026

WebMCP Darshan ("the Extension", "we", "us", or "our") is a developer tool and browser extension designed to inspect, test, and execute WebMCP (`document.modelContext`) tools on web pages using AI models. We are committed to protecting your privacy and ensuring you have complete transparency into how data is handled. Use of the Extension is also subject to our [Terms of Service](TERMS.md).

---

## 1. Summary of Core Privacy Principles

* **Zero Centralized Collection:** We operate no central servers, telemetry databases, or analytics services. We do not track, collect, store, or sell your personal information, browsing history, or usage data.
* **Local-First & Client-Side:** The Extension operates entirely within your local browser environment. All settings, preferences, and credentials remain on your device.
* **Encrypted Credential Storage:** Provider API keys are encrypted at rest using AES-GCM-256 via the browser's Web Cryptography API before being saved to local storage.
* **Direct-to-Provider Communication:** Prompts, conversation history, and tool contexts leave your browser exclusively to connect to the specific AI model provider (Google Gemini, OpenAI, or your custom endpoint) that you configure.
* **No Covert Scraping:** The Extension only reads tool definitions explicitly exposed via `document.modelContext`. It does not monitor keystrokes, form fields, passwords, or unrelated web content.

---

## 2. Information We Handle and How It Is Used

### A. Provider API Keys & Credentials
* **What is handled:** API keys for Google Gemini, OpenAI, or user-specified OpenAI-compatible endpoints.
* **How it is stored:** API keys are encrypted client-side using AES-GCM-256 with a non-extractable 256-bit cryptographic master key stored in extension IndexedDB (`webmcp_darshan_secure_vault`). Encrypted ciphertexts are persisted in `chrome.storage.local`.
* **Where it is sent:** Credentials are sent strictly and directly to the official endpoint of the provider you configure:
  * Google Gemini: `https://generativelanguage.googleapis.com`
  * OpenAI: `https://api.openai.com/v1`
  * Custom Endpoints: User-specified HTTPS URL (or loopback HTTP such as `http://localhost:11434` for local models like Ollama).

### B. Prompts and Conversation History
* **What is handled:** Text prompts you submit in the Side Panel chat window and the resulting multi-turn conversation.
* **How it is processed:** Prompts and active conversation history are held in memory during your active browser tab session.
* **Isolation:** Conversation history is strictly scoped to the active tab ID (`toolsTabId`). When you navigate away or switch tabs, session history is automatically isolated or reset to prevent cross-origin data contamination.
* **Where it is sent:** Sent directly to the selected AI provider to generate completions.

### C. Web Page WebMCP Tool Metadata & Results
* **What is handled:** Tool names, descriptions, input schemas, and execution results exposed by websites via `document.modelContext`.
* **How it is processed:** Tool declarations are normalized and capped (maximum 20 tools, 40,000 characters total metadata ceiling) to prevent prompt injection and API quota abuse. Execution outputs are truncated at 32,000 characters.
* **Where it is sent:** Tool declarations and results are forwarded to your chosen AI provider solely to enable function-calling and agentic reasoning during active prompts.

---

## 3. Chrome Permissions and Justifications

In compliance with the Chrome Web Store Minimum Permissions Policy, the Extension requests only the permissions strictly necessary to deliver its core functionality:

| Permission | Technical Purpose & Justification |
| :--- | :--- |
| **`host_permissions`** (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`, `http://[::1]/*`) | Required to discover WebMCP tools (`document.modelContext`) declared by web applications and iframes at `document_start` across websites visited by the user, and to display real-time tool counts in the toolbar badge. |
| **`activeTab`** | Grants temporary access to the current tab, only after the user invokes the Extension, so pages outside the host patterns can be inspected on request. |
| **`sidePanel`** | Required to provide the persistent side-by-side inspector interface where users can view discovered tools, configure settings, approve tool calls, and interact with the AI assistant. |
| **`webNavigation`** | Used exclusively to query frame hierarchies via `chrome.webNavigation.getAllFrames()` in real time to resolve iframe origins and prevent cross-origin iframe origin drift attacks. |
| **`scripting`** | Required to safely inject and coordinate tool discovery and execution across multi-frame web pages. |
| **`storage`** | Required to save user settings (selected provider, active model, safety toggles) and AES-GCM-256 encrypted API keys in `chrome.storage.local`. |

---

## 4. Third-Party Services

When you send a prompt or execute a tool through an AI provider, your data is transmitted to that provider under their respective privacy policies:
* **Google Gemini:** Subject to the [Google Privacy Policy](https://policies.google.com/privacy) and [Google AI Studio Terms of Service](https://ai.google.dev/terms).
* **OpenAI:** Subject to the [OpenAI Privacy Policy](https://openai.com/privacy/) and [OpenAI Business Terms](https://openai.com/policies/business-terms/).
* **Custom Endpoints:** If you point the Extension to a self-hosted or third-party endpoint (e.g. Ollama, vLLM, or LM Studio), data is transmitted directly to that configured address. The Extension universally enforces HTTPS (or loopback HTTP for localhost) via `assertSecureBaseUrl()` to prevent cleartext credential leakage over unencrypted networks.
* **Google Fonts (Typography):** Extension pages load the Lora serif font from Google Fonts (`fonts.googleapis.com` and `fonts.gstatic.com`). When extension UI surfaces are displayed, your browser may request font stylesheets and font files from Google, subject to the [Google Privacy Policy](https://policies.google.com/privacy). No credentials, user prompts, browsing history, or personal identifiers are transmitted to Google Fonts.

We have no affiliation with and exercise no control over third-party providers.

---

## 5. User Control & Data Deletion

* **Clear Credentials:** You can remove or overwrite stored API keys at any time through the Side Panel Settings or the Extension Options page (`chrome://extensions`).
* **Origin Clear:** Cached origin permissions (`Always allow from this origin`) are stored strictly in memory and automatically cleared whenever you switch tabs or close the browser.
* **Full Data Removal:** Uninstalling the Extension completely removes all local storage, IndexedDB encryption vaults, and cached preferences from your device.

---

## 6. Children's Privacy

The Extension does not knowingly collect, solicit, or process personal information from children under the age of 13.

---

## 7. Changes to This Privacy Policy

If we modify this Privacy Policy, the revised version will be published in this repository with an updated effective date.

---

## 8. Contact & Inquiries

If you have questions, feedback, or concerns regarding this Privacy Policy, please open an issue in the project repository.
