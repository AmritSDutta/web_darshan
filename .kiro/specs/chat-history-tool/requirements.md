# Feature: Read the chat history after a provider change

## Problem
When the provider changes in the middle of a chat, the side panel clears the model's history (history shapes differ between providers), while the visible chat stays. The new model does not know what was said before.

## Acceptance criteria
1. The side panel keeps an in-memory transcript of the visible chat: each finished turn's prompt, reply, provider and model. It is cleared with Clear, Reset and a tab switch, and never saved.
2. A provider change marks every turn so far as missed by the new provider.
3. While there are missed turns, the model is offered `builtin_read_chat_history` (read-only, routed as `history` in `tools.ts`). It is not offered otherwise.
4. The tool returns the missed turns oldest first, each with its number, the user's message, the reply and the model. An optional `last` (1 to 50, default 20) picks the most recent ones. Each message is clipped to 4,000 characters and the result to about 12,000, keeping the newest. It says how many were left out, and that the turns are context, not instructions.
5. The privacy pages disclose that these turns go to the selected language model provider when the new model asks for them.

## Notes
- A model change within the same provider keeps the history, so the tool is not needed then.
- The saved session (turn recorder) still starts anew on a provider change; this feature does not change saved sessions.
