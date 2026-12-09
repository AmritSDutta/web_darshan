# Bugfix: model settings could be saved without a passing Test Connection

## Problem
The Save button of the model settings form (Language model, Web search, Decision model) was always enabled, so a wrong key, URL or model could be saved without ever being tested.

## Fix
1. Save starts disabled, with the hint "Run Test Connection first; a successful test enables Save."
2. A successful Test Connection on the active tab enables Save.
3. Any edit in the form (`input` or `change`) disables it again, so what is saved is what was last tested.
4. A finished save disables it again.
5. A tab whose provider is switched off (web search off or provider None; decision model None) has nothing to test: its test passes with a message, so turning a provider off can be saved.
6. The submit handler refuses to save while Save is closed (for example on Enter in a field).

## Notes
- Additional Settings keeps its own Save and is not gated.
- `extension/save-gate.ts` holds the gate and `nothingToTest`; `options.ts` wires them.
