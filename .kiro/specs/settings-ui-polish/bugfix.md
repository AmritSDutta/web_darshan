# Bugfixes: settings UI polish

Follow-up to `sidebar-settings-to-options`.

## 1. Side panel fine print has no label
- Current: the line starts with the selections (`LM: Gemini -> gemini…`).
- Expected: it starts with **Settings** (slightly bold) and a space, then the first 20 characters of the selections. When the language model is not configured it reads `Settings not configured`. The hover tooltip is unchanged.

## 2. Theme setting is duplicated on the options page
- Current: the options page has a Theme select, and saving it can overwrite a theme chosen in the side panel with a stale value.
- Expected: the Theme select is removed from the options page. The side panel header select is the only place to change it. The options page saves no `theme`, and it follows theme changes made in the side panel.

## 3. Highlight mode control and default
- Current: a select box, defaulting to the AI model.
- Expected: two radio buttons, "Without AI" and "With the AI model". The default is Without AI. A fine-print description below the radios changes with the selection:
  - Without AI: matches your typed words against the visible text on this device, nothing is sent, no API key needed, finds words and inflections but not synonyms.
  - With the AI model: the model picks related words, lines or paragraphs by meaning, and the visible text is sent to the selected provider.
- The highlight tools are offered to the model only when the mode is explicitly `llm`.

## Unchanged
Existing stored `highlightMode` values are kept. Only users who never chose a mode get the new default.
