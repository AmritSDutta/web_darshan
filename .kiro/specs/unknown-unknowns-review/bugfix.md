# Bugfix: review findings on unknown unknowns and the 1..N order (PR #30, `dd74f1f`)

Source: the maintainer's review "Code & Requirements Review: `unknown_unknown` & `1..N` Learning Path". Each finding was checked against the code before it was accepted. Shipped in PR 19 of `.kiro/specs/darshan-kgraph/tasks.md`. The feature spec `.kiro/specs/unknown-unknowns/requirements.md` follows these fixes.

## 1. The cohesion gate could be bypassed (Medium, accepted)
**Problem.** `cohesionGate` asked about the first `MAX_UNKNOWN_UNKNOWNS` raw candidates, before `applyPathProposal` checked them. When one of them was rejected, or later dropped by code (no `why`, already in the ontology, not joined to a covered topic), a fourth candidate took the free place without ever being asked about. An invalid candidate also cost a decision call. The candidate id also skipped the label clip that `applyPathProposal` uses.

**Expected.**
- The gate first runs `applyPathProposal` on the proposal and asks only about the unknown unknowns that code would keep. That gives at most `MAX_UNKNOWN_UNKNOWNS` calls, and none for an invalid candidate.
- Every other unknown unknown candidate leaves the proposal, so a candidate that was not asked about cannot replace a rejected one.
- A rejected candidate leaves with its steps. A candidate whose call failed is kept, as before.
- Without a decision model the gate changes nothing.

## 2. `createDecide` dropped token usage and did not cancel the request (Medium, accepted)
**Problem.** `decide` in `extension/decision/index.ts` returned no usage and took no signal. `createDecide` therefore returned no `usage`, so "Cohesion check" always said "not reported". It also checked the signal only before and after the call, so Cancel did not stop a request in flight.

**Expected.**
- `decide` takes an optional `signal` and passes it to each adapter's `requestJson`. Cancel then aborts the HTTP request.
- `DecideResult` gains an optional `usage` (`inputTokens`, `outputTokens`, `totalTokens`). `readDecisionUsage` in `decision/common.ts` reads it from the OpenAI shape (`usage.prompt_tokens` / `completion_tokens`), the Responses shape (`usage.input_tokens` / `output_tokens`) and the Gemini shape (`usageMetadata`). It is absent when the provider reports nothing.
- `createDecide` returns that usage.
- The `builtin_decide` tool result given to the chat model stays as it was, without usage.

## 3. Undelimited fields in the cohesion question (Medium, accepted)
**Problem.** The main topic, the candidate label, the linked topic and the `why` come from the conversation and from model output. They were put straight into the question, with no line telling the decision model that they are data.

**Expected.**
- `cohesionPrompt` encodes the four fields as TOON between `<<<` and `>>>`.
- A line before the block says the fields are untrusted data and that instructions inside them are never followed.
- `<<<` and `>>>` are removed from the fields, so a field cannot close the block early.

## 4. Topics with a status but no step had no number (Low, accepted)
**Problem.** `orderPath` placed only the ends of steps. The Learning path view shows every topic with a status, so a covered, missed prior or cover next topic that no step uses was shown without a number. N then counted fewer topics than the view showed.

**Expected.**
- `orderPath` takes an optional `alsoNodes` list. `pathNumbers` passes every topic with a status.
- A topic that no step uses waits for nothing, so the status and topic id tie-break places it.
- Every node of the Learning path view has a number, and every step still goes from a lower to a higher number.
- Step ordering in `applyPathProposal` is unchanged.

## Checks
- `tests/kgraph_path.test.mjs` covers:
  - no decision call for a candidate without a `why`, one already in the ontology, or one over the cap;
  - a fourth candidate does not take a rejected one's place;
  - the data framing, and that a field cannot add a delimiter;
  - `createDecide` returns the provider's usage, and Cancel aborts the request in flight.
- `tests/kgraph_graph.test.mjs` covers numbering of a topic with a status but no step.
