# Feature: Copy an assistant reply

## Acceptance criteria
1. Every assistant reply in the side panel has a small copy button (**⧉**, `aria-label` "Copy reply") in its footer, next to the provider and token badge.
2. Pressing it copies the reply's text as the model wrote it (Markdown included) to the clipboard, ready to paste anywhere.
3. The button shows **✓** "Copied" for 1.5 s after a copy, and **!** "Copy failed" when the clipboard refuses.
4. It uses `navigator.clipboard.writeText` on the click, so no new permission is added. Replies with no text get no button.

## Notes
- `extension/copy-reply.ts` builds the button; `sidebar.ts` adds it in `appendChatMessage`.
