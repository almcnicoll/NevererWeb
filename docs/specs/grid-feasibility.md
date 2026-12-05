# Grid feasibility checking — spec

Status: **implemented** (v3: built as specified; deviations noted inline) · Scope: crossword editor (`crossword_edit.php` / `crossword_edit.js`) only

## 1. Goal

While a setter edits a grid, flag each clue (slot) with one of these markers:

- **impossible** (red): no word in the user's dictionaries can fill it, taking into account the knock-on constraints from crossing clues and not just its own pattern;
- **borderline-impossible** (amber): it can still be filled, but by too few words relative to how much it constrains its crossings;
- **not-in-dictionary** (blue): it is complete, but the word isn't in the user's dictionaries. This is a prompt to check the word or add it, not an error.

As a second part, optionally limit the clue-edit form's word suggestions to words that the crossing clues still allow.

Assumption, per the brief: the user's enabled dictionaries contain every acceptable word or phrase.

## 2. What exists today

| Piece | State |
|---|---|
| `GridSquare::FLAG_FEWMATCHES` (2) / `FLAG_NOMATCHES` (4) in PHP, the same constants in `crossword_edit.js` and `crossword_solve.js` | Defined and read, **never set**. Leftovers of an earlier attempt |
| `td.few-matches` / `td.no-matches` in `css/app.css` | Square *background* tints, which clash with the yellow `ui-select` highlight |
| Dictionary | Client-side. `js/dict_worker.js` keeps entries for the user's **subscribed** tomes in IndexedDB (Dexie, `entries` table, indexed on `[length+bare_letters]` and `tome_id`), syncing from `tome/*/list` (`Tome::getSubscribedForUser`). Unsubscribed tomes are deleted locally on sync |
| Grid data in JS | `allClues` (every PlacedClue: x, y, orientation, `clue.answer`, `clue.bare_letters`) and `all_squares` are refreshed after every edit via `refreshAll()` |
| User settings | None. `users` has no preference columns, and `account/manage` only edits name and email |

**Remove** the dead FEWMATCHES/NOMATCHES flags (PHP, both JS files) and the background-tint CSS. They are replaced by section 7.

## 3. Client-side vs server-side

**All matching runs client-side, in the existing dictionary web worker.** The word list already lives in each browser, and server-side matching would mean scanning about 300k rows per clue on every edit, for every client.

The server only stores the user's three settings (section 8).

## 4. Definitions

- **Slot:** a placed clue, a fixed run of squares. Length = `bare_letters.length`. Word breaks and the enumeration shape, e.g. (5,3), are **ignored**: only the total letter count matters.
- **Square domain:** the set of letters still allowed in a square, stored as a 26-bit mask. A filled square starts as `{its letter}`; a blank square starts as `A–Z`.
- **Dictionary:** the distinct `bare_letters` of entries whose `tome_id` is in the user's **enabled (subscribed) tome ids**. The id list comes from the same `tome/*/list` call the sync uses.
  - The filter is applied explicitly, not by trusting the cache. IndexedDB is per browser, not per login, so another user's tomes could still be cached in a shared browser until the next sync.
  - Entries duplicated across tomes count once.
- **Candidates(slot):** dictionary words of the slot's length that fit every square's domain.
- **Checked square:** a square that belongs to two slots.
- **Blank checked squares(slot):** checked squares in the slot that have no letter yet.

### Classification (after propagation, section 5)

| Slot fill | Condition | Marker |
|---|---|---|
| Complete | word in dictionary | none |
| Complete | word not in dictionary | **not-in-dictionary** (blue) |
| Incomplete (partial or blank) | candidates = 0 | **impossible** (red) |
| Incomplete | 0 < candidates < `multiplier` × blank checked squares | **borderline-impossible** (amber) |
| Incomplete | otherwise | none |

- `multiplier` is a per-user setting, default **2** (section 8). A slot with no blank checked squares is never borderline, because nothing else depends on it.
- **Complete slots don't constrain anything.** Their letters are already fixed in the grid, so their squares' domains are single letters whatever the dictionary says. A not-in-dictionary word therefore never makes its crossings impossible.

## 5. Algorithm: constraint propagation (AC-3)

This is the "stack of clues whose patterns have been tightened" idea from the brief. Formally it is AC-3 arc consistency; it always terminates, because domains only ever shrink.

```
init:
  domain[sq] = filled ? {letter} : A–Z            for every white square
  queue = all incomplete slots
  cand[slot] = all dictionary words of slot's length (filtered on first pass)

while queue not empty:
  slot = queue.pop()
  cand[slot] = cand[slot].filter(w => every i: w[i] ∈ domain[slot.sq[i]])
  if cand[slot] empty: continue                     # impossible; nothing to propagate
  for each position i where slot.sq[i] is checked and blank:
    allowed = { w[i] : w ∈ cand[slot] }             # union of letters at i
    if allowed ⊊ domain[sq]:
      domain[sq] &= allowed
      push the crossing slot onto queue (if incomplete and not already queued)
```

**Which clue goes red.** A slot that runs out of candidates stops propagating, so only that slot goes red. The slot that squeezed it keeps its remaining words, typically showing amber. That points the setter at the clue that actually needs changing.

Worked example: `K???K` → {KAPOK, KAYAK}. The middle square's domain becomes {P, Y}, so crossing clue 6 is re-queued, filtered to words with P or Y there, and so on outward. If a square's domain becomes empty, the crossing slot comes out with zero candidates on its next pass, i.e. impossible.

**Known limitation:** arc consistency proves impossibility, not fillability. A grid can pass and still have no complete fill. A full fill search is parked as a future enhancement; see https://github.com/almcnicoll/NevererWeb/issues/34.

### Performance

- Words are loaded once per length into an in-memory `Map<length, string[]>` in the worker, already filtered to the enabled tomes and de-duplicated. The cache is invalidated on sync completion or when the tome list changes.
- A word fits a slot if every letter `c` at position `i` satisfies `mask[i] & (1 << c)`. No regexes in the hot loop.
- A full recompute after each grid change takes an estimated tens of ms for a 15×15, so there is no incremental bookkeeping.
- Each run carries a request id, and a newer run supersedes older ones (the `latestAnagramRequestId` pattern).

## 6. Data flow

1. `crossword_edit.js`, after `refreshAll()` completes (debounced about 300 ms) and only when the feature is **on**, posts this to the worker:
   `{type: "checkFeasibility", requestId, tomeIds, slots: [{id, orientation, squares: [[x,y]...], letters: "K???K"}]}`
2. The worker runs section 5 and replies:
   `{type: "feasibilityResults", requestId, slots: [{id, marker, count, sample}], squares: {"x,y": {across: mask, down: mask}}}`
   - `sample` holds up to 5 candidates, for tooltips.
   - `squares[...][orientation]` is the set of letters **the slot of that orientation** allows in that square: the union of its candidates' letters there. For a complete slot it is that slot's letter; with no slot in that orientation it is `A–Z`. Section 9 uses it.
   - Stale request ids are dropped.
3. The editor applies the markers (section 7) and keeps `squares` for suggestion filtering (section 9).

**Guard:** nothing runs until the initial dictionary sync has completed (`syncCompleteEntries`), because a partial word list would give false impossibles. Until then the toolbar button's tooltip says "Clue checking will start when the dictionary sync completes" (the status bar is busy showing sync progress).

## 7. Display

The outline goes on the **outside edges of the slot only**: top and bottom of every square plus both ends for an across slot, and the mirror of that for a down slot. Internal lines between squares are unchanged.

```css
:root {
  --feasibility-impossible: #dc3545;              /* red */
  --feasibility-borderline-impossible: #fd7e14;   /* amber */
  --feasibility-not-in-dictionary: #0d6efd;       /* blue */
}
td.crossword-grid-square {
  box-shadow:
    inset 0  3px 0 var(--edge-top,    transparent),
    inset -3px 0 0 var(--edge-right,  transparent),
    inset 0 -3px 0 var(--edge-bottom, transparent),
    inset 3px  0 0 var(--edge-left,   transparent);
}
```

- JS sets `--edge-*` per square. Inset `box-shadow` adds no layout shift, leaves cell borders alone, and stacks with the `ui-select` background and the `conflict` letter style.
- Where two flagged slots claim the same edge of a square, precedence is **red > amber > blue**.
- Classes `impossible`, `borderline-impossible` and `not-in-dictionary` are added to the slot's grid squares and to its clue-list row. The row shows a coloured left bar.
- The clue-list row gets a tooltip, e.g. "No dictionary words fit", "Only 2 words fit (3 crossings still open): KAPOK, KAYAK", or "Not in your dictionaries — check the spelling or add it to a dictionary".
- Each outlined grid square gets the same explanation, one line per flagged clue through it, labelled with the clue (e.g. "1 across: …" / "6 down: …").
- When the feature is off, every marker is cleared.
- Print styles (`css/print.css`) suppress the markers.

## 8. Settings (per user, persist across grids and logins)

| Setting | Type | Default | Where it's changed |
|---|---|---|---|
| `feasibility_enabled` | bool | on | Toggle switch in the editor toolbar (next to print / settings), mirrored on `account/manage` |
| `feasibility_limit_suggestions` | bool | off | Toggle in the suggestions area of the clue-edit and new-clue forms (section 9) |
| `feasibility_borderline_multiplier` | decimal(3,1), range 0.5–10 | 2.0 | `account/manage`, in a new "Settings" section |

**Storage:** a key-value `user_settings` table (migration v41), one row per user and setting, unique on `(user_id, name)`.

- `Security\UserSetting::DEFINITIONS` declares each setting's type, default and range, so **adding a future setting needs no migration**: add an entry there.
- `getAllFor()` fills in defaults for anything not yet saved; `setFor()` validates and upserts.
- The settings reach the page as `userSettings` via `DataTransfer::emit()` on `crossword_edit.php`.

**Saving toggles:** a new `ajax/user.php` with action `setting`.

- It takes POST `name`, `value`; unknown names (anything not in `DEFINITIONS`) and invalid values are rejected with a 400.
- Toggles save immediately with no page reload; a failure shows a toast via `makeToast()`.

## 9. Limited suggestions

- The toggle appears in the suggestions area of the clue forms (`SuggestedWordsViewComponent`), and only when `feasibility_enabled` is on.
  - When the overall feature is off, the toggle is **hidden** and suggestions are unfiltered.
  - Its stored value is left untouched, so turning the feature back on restores the user's choice.
- On the **edit** form, the crossing constraints come from a separate worker run with the clue being edited left out (`purpose: "suggestions"`). Otherwise the clue's own current pattern would already have narrowed its crossings, and changing the pattern in the form would be wrongly blocked. The new-clue form uses the whole-grid run.
- When on, the normal pattern-match suggestions for the form's current row, column, orientation and answer are filtered further. A suggested word `w` is kept only if, for every square `i` the slot would occupy, `w[i]` is in `squares[sq_i][other orientation]` from the last feasibility run.
  - Only the **crossing** constraint is used. The slot's own current letters are already applied by the form's pattern, and the user may be editing them.
  - This also works for the new-clue form, where the slot doesn't exist yet.
- Show a "n hidden by crossings" note under the list, so the filtering is never silent.
- If no feasibility result is available yet (sync pending, or a run in flight), show the unfiltered suggestions with that note.

## 10. Out of scope

- The solve page (`crossword_solve.php`). It should never hint at answers.
- Proving a full fill exists. This is parked as https://github.com/almcnicoll/NevererWeb/issues/34.
- Matching on enumeration shape.

## 11. Tests

- **JS:** pure functions `propagate()` and `filterByCrossings()` in `js/feasibility.js` (`tests/js/feasibility.test.js`), plus the worker message path against the fake Dexie (`tests/js/dict_worker.feasibility.test.js`). Run with `node --test tests/js/`. Cases:
  - the KAPOK/KAYAK knock-on;
  - an empty-domain cascade;
  - complete not-in-dictionary is blue and doesn't constrain its crossings;
  - borderline threshold with a multiplier of 2 and with a non-default multiplier;
  - a slot with no blank checked squares is never borderline;
  - only the enabled tome ids are used;
  - stale request ids are discarded.
- **PHP:** `tests/php/UserSettingTest.php` covers defaults, typed round-trip, upsert without duplicates, and rejection of unknown names and invalid values.
- **Manual:**
  - seeded red, amber and blue clues render correctly with a clue selected;
  - toggles survive a reload and a logout/login;
  - the limit-suggestions toggle hides when the overall feature is off and its value is restored when it's turned back on.

## 12. Side note

`getAllMatchingEntriesByPattern`'s `noLettersSpecified` compared against `"".repeat(length)` instead of `"?".repeat(length)`, so the regex-skip fast path never fired. Fixed alongside this feature.
