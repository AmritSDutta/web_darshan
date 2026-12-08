# Feature: every prompt but the decision model's in one directory, with a replaceable date and a persona prefix

Raised by the maintainer on 2026-12-08. Shipped in PR 16 of `.kiro/specs/darshan-kgraph/tasks.md`.

## Acceptance criteria

1. **One directory.** Every prompt except the decision model's (`extension/decision/`) is a file in `extension/prompts/`, one file per prompt: `chat-system.md`, `suggest-query.md`, `connection-ping.md`, `ontology.md`, `learning-path.md`, `questions.md`. Pieces that go inside a prompt live in `extension/prompts/fragments/`: `ontology-context.md` (the "Session Ontology Context" block, appended to the chat system prompt) and `tool-date.md` (the date line of the tool text). esbuild bundles them as text; Node tests load them the same way (`tests/support/md-loader.mjs`).
2. **Month date.** Every prompt carries "Let's deliberate as of {current_month}, {current_year}." The chat system prompt uses it in place of its exact date.
3. **Tool text.** Each tool's text sent with a chat request ends with the same date at month resolution ("(As of {current_month}, {current_year}.)"). It has no persona line.
4. **Filled at use.** At use the prompt is read, `{persona}`, `{current_month}` and `{current_year}` (and any other placeholder of that prompt, such as `{tools}`) are replaced, and the result is sent. No placeholder reaches a provider.
5. **Personas.** Three personas: technologist, general and student, picked on the Settings page (Additional Settings, saved with its Save button as `persona`). The default is technologist.
6. **Persona prefix.** Every prompt begins with `{persona}`, replaced at use with a couple of lines written for the chosen persona. The tool text, the fragments and the decision prompts do not have it. The Session Ontology Context block is part of the chat system prompt, which already begins with the persona and carries the date, so it has neither of its own.
7. **Persona files.** The lines of each persona are `extension/prompts/personas/<persona>.md`.
