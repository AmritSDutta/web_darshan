# Bugfix: findings of the 3.0.0 review (REVIEW-3-0-0, range 7067979..50a06b8)

## 1. Medium: a delete during the archive worker's idle close lost the archived copy
- **Problem:** five seconds after its last reply the archive client closed the worker outside its request queue. A request made while that close was in flight was posted to the closing worker, which the client then terminated; the request failed with "The archive worker stopped.", and the delete flow removed the session as "not archived". "Clear saved conversations" failed the same way for every session.
- **Expected:** closing the worker (idle close, `shutdown`, `deleteStore`) runs in the same queue as every request. A request made during a close waits for it, then starts a fresh worker. Nothing is lost.

## 2. Low: two privacy statements were not exact
- **Problem:** the past-session row said "no conversation text is sent", but match titles are the start of each session's first prompt. The "What leaves your device" table had no rows for the conversation sent on Update, the topics and topic-name searches of Suggest questions, the ontology summary and tool results, or past-session matches.
- **Expected:** `PRIVACY.md` and `privacy.html` list each of these flows in that table, and the past-session row says that a title is the start of the first prompt (up to 80 characters).

## 3. Low: the read-only scan missed `INSERT`
- **Problem:** `INSERT (n:Term {...})` passed the write-clause scan. The stats check caught it, rebuilt the mirror and refused the query, so there was no data impact, but the first line of defence was incomplete.
- **Expected:** `INSERT` is a write clause; the query is refused before it reaches the engine.

## 4. Low: lone UTF-16 surrogates broke archiving and queries
- **Problem:** the engine refuses parameters with an unpaired surrogate ("invalid params JSON"). Titles (cut to 80 characters), labels, definitions and graph labels were cut by UTF-16 length and could split an emoji, and `validateRecord` kept lone surrogates from model or pasted text. Such a session could not be archived (it was deleted as "not archived") or queried.
- **Expected:** text is never cut inside a surrogate pair, and records, profiles and the mirror title are made well-formed (a lone surrogate becomes U+FFFD, the same way for ids and the references to them).

## Unchanged
Everything else. Tests: `tests/review_fixes.test.mjs` (each finding reproduced against the old code before the fix).
