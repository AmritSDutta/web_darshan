# Bugfix: Suggest questions searched every picked topic before the model call

Found after commit `e224bc1` on `release/3.0.0` (2026-12-09). Fixed in PR 17 of `.kiro/specs/darshan-kgraph/tasks.md`.

## Problem
1. Suggest questions searched the web once for every picked topic (up to 8) before it called the language model, and put the titles and excerpts of the results in the prompt (`recent[N]{topic,title,snippet}`).
2. **Search calls were spent on failed runs.** A run that then failed at the model step (provider error, invalid reply, no usable question, Cancel) saved nothing, so its searches and links were lost, and Retry searched again.
3. **Web page text reached the model.** The excerpts are text from other people's pages, an indirect prompt-injection path that the step did not have before.
4. Every topic was searched, whether its questions needed outside reading or not.

## Expected
1. The order is as before `e224bc1`: the model writes the questions first, from the picked topics only (TOON), with no web page text.
2. **The model decides.** Its JSON answer may carry an optional `search` list: `{ "topic": "<label>", "query": "<short query>" }`. Code searches only those topics, after the questions passed the checks, once per topic (picked topics only; a missing query becomes "<label> explained"; a query is cut to 120 characters). An empty or missing list means no search.
3. A run that fails at the model step makes no search call.
4. The results only become reading links (https only, two per topic), as before. A failed search is a note.
5. The prompt keeps the sharper question rules of `e224bc1`, without the parts that referred to the recent pages.
6. Privacy text: the language model gets only the picked topics; the search provider gets a short query about each topic the model asked reading for.

## Unchanged
The one-time confirmation per search provider, the note without a web search provider, the replacement of questions per topic, the study set format.
