# Bugfix: the selected session lost its highlight when the mouse moved away

## Problem
On the Sessions tab, a selected session kept `aria-selected="true"` and every action used it, but it was styled only with a thicker grey border and bold text. Only `:hover` turned the border to the text colour. So the row looked selected while the mouse was over it and seemed to lose the selection once the mouse moved away.

## Fix
1. The selected row has an accent border (2px) and a light accent tint (`color-mix` 14%), on and off hover. The text keeps 4.5:1 contrast on the tint in every theme (tested).
2. A second click on the selected row, or Enter or Space, deselects it: the actions hide and the Graph tab's active session is cleared.
3. While Update, Retry, Suggest questions or Delete runs, clicks on the list are ignored and the list shows a progress cursor, so the selection cannot change mid-run.
4. The session stays selected after an action completes, so the Graph tab keeps showing it. Delete still clears the selection, since the session is gone.

## Notes
- `options/format.ts` `nextSelection` holds the rule; `sessions-section.ts` applies it.
