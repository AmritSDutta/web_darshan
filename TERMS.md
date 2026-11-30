# Terms of Service & End User Agreement

**Effective Date:** November 30, 2026  
**Last Updated:** November 30, 2026

PLEASE READ THIS AGREEMENT CAREFULLY BEFORE INSTALLING OR USING **WebMCP Multi-Provider Inspector** ("the Extension", "the Software"). BY DOWNLOADING, INSTALLING, LOADING UNPACKED, OR USING THIS EXTENSION, YOU ACKNOWLEDGE THAT YOU HAVE READ, UNDERSTOOD, AND AGREE TO BE BOUND BY THESE TERMS. IF YOU DO NOT AGREE, DO NOT INSTALL OR USE THE EXTENSION.

---

## 1. Description of the Software

WebMCP Multi-Provider Inspector is a local developer tool and Chrome browser extension designed to inspect, test, and execute WebMCP (`document.modelContext`) tools on web pages with AI text models. The Software is provided as a client-side utility and does not include hosting, server-side infrastructure, or AI API quota.

---

## 2. Artificial Intelligence Outputs & Autonomous Action Disclaimer

### A. Probabilistic & Non-Deterministic Nature of AI
You expressly understand and agree that artificial intelligence models (including Google Gemini, OpenAI models, and custom LLM endpoints) generate probabilistic and non-deterministic text and function calls. Models may:
* Hallucinate facts, code, or parameters.
* Misinterpret web page context, DOM structures, or tool schemas.
* Propose tool invocations that could alter, delete, or overwrite web page data or application state.

### B. Human-in-the-Loop & Sole Responsibility for Tool Approvals
The Extension provides a Guarded Execution Gate (`guardedExecute`) that intercepts state-modifying tool calls and prompts for human approval:
* **Your Sole Duty:** You bear sole and exclusive responsibility for inspecting tool names, verified origin domains, and full JSON argument payloads before clicking "Allow once" or "Always allow from this origin".
* **Assumption of Risk:** If you approve an execution, disable confirmation prompts in settings, or select "Always allow from this origin", you assume 100% of the risk and legal responsibility for any resulting page mutations, transactions, form submissions, or state changes.
* **No Developer Liability:** The developer shall have no liability whatsoever for any actions taken on websites or web applications as a result of model-initiated or user-initiated tool executions.

---

## 3. Third-Party Web Sites & Unverified Tool Implementations

* The Extension discovers tools registered dynamically on `document.modelContext` by visited web pages and embedded iframes.
* The developer does not create, review, verify, or endorse the code, descriptions, or security of tools exposed by third-party websites.
* You acknowledge that interacting with adversarial or untrusted web pages carries inherent risks (including prompt injection and malicious tool descriptions). You use the Extension on untrusted websites strictly at your own risk.

---

## 4. User API Keys, Billing, and Provider Quotas

* **Bring-Your-Own-Key:** The Software operates on a "Bring Your Own Key" (BYOK) model. You supply your own API credentials for Google Gemini, OpenAI, or compatible endpoints.
* **Sole Expense:** You are exclusively responsible for all token consumption, API fees, charges, subscription costs, and billing incurred on your provider accounts.
* **No Billing Liability:** The developer is not affiliated with Google or OpenAI and shall not be liable for any billing spikes, depleted credits, rate-limiting, or provider account suspensions resulting from using the Extension.

---

## 5. Security on Shared or Compromised Workstations

While the Extension encrypts credentials at rest using AES-GCM-256 via the Web Cryptography API and a non-extractable key in IndexedDB, local storage security depends on the integrity of your host operating system and browser profile. You are responsible for safeguarding your machine and must not store sensitive API keys on shared, public, or untrusted devices.

---

## 6. DISCLAIMER OF ALL WARRANTIES ("AS IS")

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW:
* THE SOFTWARE IS PROVIDED ON AN **"AS IS"** AND **"AS AVAILABLE"** BASIS, WITH ALL FAULTS AND WITHOUT WARRANTY OF ANY KIND.
* THE DEVELOPER AND COPYRIGHT HOLDERS EXPRESSLY DISCLAIM ALL WARRANTIES, WHETHER EXPRESS, IMPLIED, STATUTORY, OR OTHERWISE, INCLUDING BUT NOT LIMITED TO THE IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, ACCURACY, AND NON-INFRINGEMENT.
* THE DEVELOPER DOES NOT WARRANT THAT THE SOFTWARE WILL BE ERROR-FREE, UNINTERRUPTED, SECURE, ACCURATE, FREE OF HARMFUL COMPONENTS, OR THAT IT WILL SATISFY YOUR SPECIFIC REQUIREMENTS.

---

## 7. LIMITATION OF LIABILITY

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW:
* IN NO EVENT SHALL THE DEVELOPER, AUTHORS, OR COPYRIGHT HOLDERS BE LIABLE TO YOU OR ANY THIRD PARTY FOR ANY DIRECT, INDIRECT, INCIDENTAL, CONSEQUENTIAL, SPECIAL, PUNITIVE, OR EXEMPLARY DAMAGES WHATSOEVER (INCLUDING, WITHOUT LIMITATION, DAMAGES FOR LOSS OF PROFITS, DATA LOSS, CORRUPTION OF WEB PAGE STATE, LOSS OF GOODWILL, WORK STOPPAGE, COMPUTER FAILURE OR MALFUNCTION, OR ANY OTHER COMMERCIAL DAMAGES OR LOSSES) ARISING OUT OF OR RELATED TO YOUR USE OF OR INABILITY TO USE THE SOFTWARE, REGARDLESS OF THE THEORY OF LIABILITY (WHETHER IN CONTRACT, TORT, STRICT LIABILITY, OR OTHERWISE), EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.
* IN NO EVENT SHALL THE TOTAL AGGREGATE LIABILITY OF THE DEVELOPER FOR ALL CLAIMS ARISING OUT OF OR RELATING TO THIS AGREEMENT OR THE SOFTWARE EXCEED THE GREATER OF: (A) THE TOTAL AMOUNT YOU PAID TO THE DEVELOPER FOR THE SOFTWARE (WHICH IS ZERO FOR FREE SOFTWARE), OR (B) TEN UNITED STATES DOLLARS ($10.00 USD).

---

## 8. USER INDEMNIFICATION

You agree to defend, indemnify, and hold harmless the developer, contributors, and copyright holders from and against any and all claims, demands, liabilities, damages, losses, fines, penalties, costs, and expenses (including reasonable attorneys' fees) arising out of or related to:
1. Your use or misuse of the Software;
2. Any prompts, inputs, or content you submit through the Software;
3. Any tool executions or actions you approve or perform on web pages;
4. Any breach of these Terms by you; or
5. Your violation of any third-party rights, terms of service of visited websites, or applicable laws.

---

## 9. Compliance with Third-Party Terms

You agree to comply with all applicable third-party terms of service when using the Extension, including the Google Chrome Web Store Terms of Service, Google AI Studio / Gemini Terms of Service, and OpenAI Terms of Use.

---

## 10. Severability & Entire Agreement

If any provision of these Terms is found to be invalid, illegal, or unenforceable under applicable law, such provision shall be enforced to the maximum extent permissible, and the remaining provisions shall continue in full force and effect. These Terms constitute the entire agreement between you and the developer regarding the Software.
