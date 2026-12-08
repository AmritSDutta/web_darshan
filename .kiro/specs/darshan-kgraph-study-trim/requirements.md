# Feature: Compact token usage, Annotate removed, reading links always on

Changes requested after using 3.0.0 builds of the Graph tab. Shipped in the same pull request as PR 12 (archive of deleted sessions) of `.kiro/specs/darshan-kgraph/tasks.md`. Supersedes the Annotate and reading-link parts of requirement 7 of `.kiro/specs/darshan-kgraph/requirements.md`.

## Acceptance criteria

### 1. Compact token usage
1. The usage line starts with "Tokens" once. Steps follow, separated by a dot, each as `<Step> <N> call(s) ↑<in> ↓<out>`, for example `Tokens · Ontology 1 call ↑864 ↓2348 · Learning path 1 call ↑1272 ↓1326 · Questions 1 call ↑338 ↓104`. The word "tokens" is not repeated per step.
2. ↑ is input and ↓ is output. Each arrow has its own colour taken from the active theme (input: the theme accent; output: the theme's second highlight colour), so the two differ in every theme. Each arrow meets 3:1 contrast against the page background (non-text graphic, WCAG 2.1 AA). The numbers stay in the theme's muted text colour.
3. The arrows carry an accessible name ("input tokens", "output tokens"), so screen readers do not depend on the icon.
4. A step whose provider reported no usage shows `<N> call(s), not reported`. Nothing is estimated. A session with no recorded run shows "Tokens: no run recorded for this session yet."
5. The same line is used in the Graph header and on the Sessions tab.

### 2. Annotate removed
1. The Annotate button, its run, its prompt and its core module are removed. No new topic details are produced.
2. Records that already carry `details` on topics (from earlier 3.0.0 builds or imports) still validate and load, so nothing breaks; the details are no longer shown or sent to the RelateDB mirror.
3. Annotate usage recorded by earlier builds is not shown in the usage line.

### 3. Reading links always on
1. The "Reading links" switch is removed. Suggest questions adds reading links when a web search provider is set up in Settings (Web search). *(Since PR 17: only for the topics the model asks reading for, after the questions; see `.kiro/specs/questions-search-on-request/bugfix.md`.)*
2. Without a web search provider, questions are still written and a note says how to get reading links.
3. Only the topic names are searched, after the one-time confirmation per search provider (unchanged). At most two `https` links per topic (unchanged).
4. Privacy text says reading links are added whenever web search is set up.
