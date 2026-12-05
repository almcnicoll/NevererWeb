# NevererWeb — Agent Context File

> **This file should always be read at the start of any Copilot/AI agent chat on this project.**

---

## Project Overview

**NevererWeb** is a PHP web application for creating, editing, sharing and solving cryptic and standard crossword puzzles. It is the web edition of "The Neverer" crossword editor.

- **GitHub repository & issues:** https://github.com/almcnicoll/NevererWeb
- **GitHub Issues list:** https://github.com/almcnicoll/NevererWeb/issues
- **GitHub Project board:** https://github.com/users/almcnicoll/projects/1
- **Language:** PHP (backend), JavaScript/jQuery (frontend), MySQL (database)
- **Frontend framework:** Bootstrap 5.3
- **Local dev environment:** Laragon (`C:\laragon\www\NevererWeb\`)

---

## Key Features

- 2nd-order (180°) and 4th-order (90°) rotational grid symmetry
- Interactive crossword grid editor
- Word suggestions from built-in English dictionary (SOWPODS + names/idioms)
- Anagram builder
- Print/PDF export via mPDF
- Interactive solve mode (shareable link)
- Local accounts + Google OAuth2 login
- User-managed custom word dictionaries ("Tomes") with saved clues ("TomeClues")

---

## Architecture & Directory Structure

```
/
├── index.php              # Front controller / router
├── autoload.php           # PSR-style autoloader (maps namespace\Class → class/Namespace/Class.php)
├── ajax/                  # AJAX endpoint handlers (called as /ajax/[name]/*)
│   ├── crossword.php
│   ├── placed_clue.php    # Create/update/find/delete placed clues; TomeClue saving
│   ├── tome_clue.php
│   ├── tome_entry.php
│   ├── template.php       # Create (save a crossword's grid as a template) / delete grid templates
│   ├── user.php           # Save a user setting (whitelisted via Security\UserSetting::DEFINITIONS)
│   └── tome.php
├── class/                 # PHP classes (namespaced)
│   ├── Basic/
│   │   ├── BaseClass.php  # Root base class; expose() returns get_object_vars()
│   │   ├── db.php         # PDO connection singleton
│   │   ├── Model.php      # ORM base: find/findFirst/getById/save/delete
│   │   └── Typed_List.php # Generic typed collection; expose() via BaseClass
│   ├── Crosswords/
│   │   ├── Clue.php           # The clue text/answer (no grid context)
│   │   ├── Crossword.php      # Crossword entity; setClueNumbers(), getExistingSymmetryClues()
│   │   ├── PlacedClue.php     # Clue placed in a grid (x, y, orientation); getRotatedClue()
│   │   ├── PlacedClue_List.php
│   │   └── Template.php       # Reusable blank grid (size, symmetry, clue positions/lengths); checksum(), createCrossword()
│   ├── Dictionaries/
│   │   ├── Tome.php           # A user's word list / dictionary
│   │   ├── TomeEntry.php      # A word entry in a Tome
│   │   └── TomeClue.php       # A saved clue in a Tome (word + question + explanation)
│   ├── Security/
│   │   ├── User.php
│   │   ├── UserSetting.php    # Key-value per-user settings; DEFINITIONS = name => type/default/range
│   │   ├── Config.php
│   │   └── PageInfo.php
│   ├── UI/                    # Bootstrap UI component builders (forms, modals, etc.)
│   └── Logging/LoggedError.php
├── pages/                 # Page view files (included by index.php)
│   ├── crossword_index.php
│   ├── crossword_create.php
│   ├── crossword_edit.php      # Main editing UI; "This may also affect" warning div here
│   ├── crossword_solve.php     # Solve/share page (no symmetry warning UI)
│   ├── crossword_export.php
│   ├── template_index.php      # Grid templates list; crossword_create.php embeds the same table (inc/template_table.php)
│   ├── dictionary_*.php
│   └── ...
├── js/
│   ├── app.js
│   ├── crossword_edit.js   # Main editor JS; populateEditForm(), createClue(), updateClue()
│   ├── crossword_solve.js  # Solver JS; populateEditForm() (different version, no symmetry warning)
│   ├── feasibility.js      # Pure AC-3 engine: propagate(), filterByCrossings() (worker + node tests)
│   ├── crossword_feasibility.js # Editor side: builds slots, draws red/amber/blue clue outlines, suggestion filter
│   └── ...
├── sql/
│   ├── create-tables.sql
│   └── db-updates.sql      # Versioned migration script (currently at version 41)
└── inc/                    # Shared PHP includes (header, footer, login checks)
```

---

## Routing

URLs are parsed by `index.php` using `.htaccess` rewriting into `?params=...`:
- `/crossword/edit/42` → loads `pages/crossword_edit.php` with `$params = ['42']`
- `/ajax/placed_clue/*/find/42` → loads `ajax/placed_clue.php` with action `find` and `$params = ['42']`
- The `*` in AJAX routes is a wildcard; action is the first element of `$params` after shift

---

## ORM / Data Layer

- `Basic\Model` is the ORM base. Key methods:
  - `save($onDuplicateKeyUpdate = false)` — INSERT or UPDATE based on whether `id` is set and exists in DB. Pass `true` to append `ON DUPLICATE KEY UPDATE`.
  - `find($criteria, $orderBy)` — returns array of objects
  - `findFirst($criteria)` — returns single object or null
  - `getById($id)` — convenience wrapper
  - `delete()` — deletes by id
- `place_number` on `PlacedClue` is recalculated via `setClueNumbers()` SQL (ROW_NUMBER over y,x) after every `PlacedClue::save()`.
- `expose()` on any object returns `get_object_vars()` — used to serialise for JSON AJAX responses.
- `Typed_List::expose()` returns `get_object_vars($this)` which includes `_list` — the JS side reads `arr["additional"]["_list"]` to access symmetry clues.

---

## Symmetry System

- Crosswords have `rotational_symmetry_order`: 1 (none), 2 (180°), 4 (90°/4-way)
- `PlacedClue::getRotatedClue(int $degrees)` — returns a new (unsaved) PlacedClue at the rotated position
  - 180°: `x = cols-x-1`, `y = rows-y-1`, then subtract `(length-1)` from x (ACROSS) or y (DOWN) to get start
  - 90° and 270° swap orientation and recalculate using `lastRow()`/`lastCol()`
- `Crossword::getExistingSymmetryClues(PlacedClue $placedClue)` — finds actual DB clues that match the symmetry rotations of the given clue
- `PlacedClue::getSymmetryClues()` — convenience wrapper calling `getExistingSymmetryClues`
- "This may also affect: X across/down" warning is shown in `crossword_edit.php` / `crossword_edit.js` when editing a clue that has symmetry partners

---

## Database

- MySQL; accessed via PDO in `Basic\db`
- Key tables: `crosswords`, `placedclues`, `clues`, `templates`, `user_settings`, `tomes`, `tome_entries`, `tome_clues`, `users`, `subscriptions`, `faqs`
- `tome_clues` has unique index `by_entry` on `(tome_id, cryptic, question)` (originally `tomeentry_id`, renamed in v36)
- Migration script: `sql/db-updates.sql` — versioned with `/* VERSION N */` comments; currently at v41

---

## Grid Templates

- `templates` table (v40): `user_id` NULL = built-in (seeded in v40, visible to all); otherwise private to that user. The grid is stored as `clues`, a JSON list of `[x, y, 'across'|'down', length]` — no letters
- "Save as template" (button on `crossword_edit.php`) → `ajax/template.php` `create` → `Template::fromCrossword()`. Create-from-template is `/crossword/create?template=ID` → `Template::createCrossword()` (blank `?` clues, all in one transaction)
- "Your crosswords" count = `Template::countUserCrosswordsByChecksum()`: one query over the user's crosswords, fingerprinting each by `Template::checksum()` (rows, cols and every clue's x/y/orientation/length — **not** symmetry). So crosswords with an identical clue pattern count whether or not they came from the template. Checksums are computed on the fly, never stored, so there is nothing to keep in sync when clues change

---

## Grid Feasibility

- Spec: `docs/specs/grid-feasibility.md`. Editor-only (never on the solve page). Runs entirely client-side in `dict_worker.js` (`checkFeasibility` message) using AC-3 constraint propagation over the user's **enabled** tomes (`serverTomeIds`): the IndexedDB cache is per browser, not per login, so always filter by tome id
- Markers are clue outlines drawn with inset `box-shadow` via per-square `--edge-*` CSS variables (not borders, not backgrounds), so they never clash with `ui-select` or `conflict` styling. Precedence on shared edges: red (`impossible`) > amber (`borderline-impossible`) > blue (`not-in-dictionary`)
- Nothing runs until the dictionary sync completes, because a partial word list gives false "impossible" flags
- User settings live in `user_settings` (v41). To add a setting, add it to `Security\UserSetting::DEFINITIONS`; no migration is needed. The old `GridSquare::FLAG_FEWMATCHES`/`FLAG_NOMATCHES` stubs were removed in favour of this
- Full-fill search (proving a grid *can* be completed) is parked as GitHub issue #34; read its note before starting it
- Suggested-word lists (`dictionary.populateSuggestedWords`) render a page at a time as you scroll. Page size and load-ahead distance are the `suggestions_page_size` / `suggestions_load_ahead` user settings. Each pattern lookup carries a `lookupId`, and results that aren't the newest for their list are dropped
- The anagram finder is only pre-filled from a complete answer (no `?`). Running it only when its panel is opened was considered and parked: the owner prefers results to be ready and waiting

---

## GitHub Issues (resolved as of Aug 2026)

Every issue tracked below is now closed on GitHub (with a comment referencing the fixing commit). Kept here as a historical record since the descriptions explain *why* parts of the code look the way they do. Check https://github.com/almcnicoll/NevererWeb/issues for anything filed since.

### Bugs
| # | Title | Status |
|---|-------|--------|
| ~~#27~~ | ~~Saving clue to database causes save failure when entry already exists~~ | **FIXED** — `TomeClue::save()` now called with `true` (`ON DUPLICATE KEY UPDATE`) in both `create` and `update` cases in `ajax/placed_clue.php`. This only actually worked once `Basic\Model::save(true)` itself was fixed to exclude `id`/`created` from the `ON DUPLICATE KEY UPDATE` clause — see Notes for Agents below |
| ~~#20~~ | ~~"This may also affect" incorrect~~ | **CLOSED — not a bug.** Reporter misunderstood: the warning refers to the symmetry-rotated clue, not intersecting clues, so two across clues at opposite corners of the grid legitimately affecting each other is correct behaviour |

*No currently-open bugs.*

### Enhancements
| # | Title | Resolution |
|---|-------|-----------|
| ~~#33~~ | ~~Set default dictionary on create~~ | **FIXED** — `pages/dictionary_create.php`: after saving a new Tome, if `$user->default_dictionary` is null, set it to the new tome's id and save the user |
| ~~#32~~ | ~~Prompt when there's no default dictionary~~ | **FIXED** — `pages/crossword_edit.php`: inline prompt with a link to `/dictionary/create`, attached directly after the disabled "Save clue to dictionary" checkbox via `BootstrapFormField::setAfterHtml()` (an earlier version used `BootstrapForm::addHtml()`, which always renders at the top of the form regardless of call site, so the message ended up disconnected from the checkbox it explains) |
| ~~#31~~ | ~~Ability to filter words in anagram list~~ | **FIXED** — new "Exclude words" box in `UI\AnagramFinderViewComponent`; `js/dict_worker.js`'s `getAnagrams()` drops excluded words from the candidate pool *before* searching (not filtered from results afterward), so an excluded word can never appear in any solution |
| ~~#30~~ | ~~New anagram request should abort previous ones~~ | **FIXED** — `js/dict_worker.js`: `search()`/`getAnagrams()` use a per-request id (`latestAnagramRequestId`) instead of a shared abort boolean, so a new request can't accidentally un-abort an older in-flight one, and `search()` now yields periodically (real `setTimeout`, tunable via `anagramSearchTuning`) so a request already mid-recursion can actually be interrupted, not just one that hasn't started yet |
| ~~#19~~ | ~~Word definitions~~ | **FIXED** — `js/dict_master.js`: `dictionary.getDefinition()` using the Free Dictionary API (`dictionaryapi.dev`) with a local cache, and `dictionary.initDefinitionPopovers()` which attaches Bootstrap popovers via event delegation on `td.suggested-word-list-item` cells — showing definitions on mouseover. Must use the vanilla `bootstrap.Popover` API (`new bootstrap.Popover(el, ...)`, `bootstrap.Popover.getInstance(el)`) — see Notes for Agents below |
| ~~#14~~ | ~~Mobile interface~~ | **FIXED (scoped)** — fixed the specific bug from the issue's screenshot: Bootstrap's `col-1` grid class applied to the "+ New"/"+ Import" buttons in `crossword_index.php`/`dictionary_index.php`, outside of any `.row`, forced them to ~8% width regardless of viewport and squeezed the button text into unreadable vertical letter-stacks on phone screens. Replaced with a `d-grid gap-2 d-md-flex` button group (stacks full-width on mobile, inline from `md` up). This addressed the diagnosed bug only, not a full mobile redesign — the crossword grid itself was intentionally left untouched |
| ~~#8~~ | ~~Inline JS replacement library~~ | **FIXED** — new `UI\DataTransfer` class emits `<script type="application/json" class="data-transfer">` blocks (read by the pre-existing `transferData()` in `js/app.js`) instead of inline `<script>` blocks with PHP values interpolated directly into executable JS. Replaced every such spot, including the one flagged by `index.php`'s own `TODO #8` comment |
| ~~#7~~ | ~~Toasts for error/confirmation messages~~ | **FIXED** — replaced remaining `alert()` calls with the existing `makeToast()` toast system; `createClue()`/`editClue()`/`editSettings()` in `crossword_edit.js`/`crossword_solve.js` now have a fail handler (`displayAjaxError`) where a failed save previously gave no feedback at all and the modal closed as if it had succeeded |

*No currently-open enhancements.*

---

## Deploy

Production is https://neverer.uk, hosted on Plesk, which deploys from the `main` branch. **After pushing `main` to `origin`:**

1. **Trigger the Plesk git webhook** so the server pulls the new `main`. The URL is in `CLAUDE.local.md`; it is not committed, because the repo is public and the URL lets anyone trigger a deploy. If `CLAUDE.local.md` is missing, ask the owner for the URL.
   - **Check first whether it's already live.** In Dec 2026 a push to `main` was live before the webhook was called, so GitHub probably calls it on push. Fetch a file changed in the push from https://neverer.uk and compare.
   - **Always skip TLS verification for this webhook** (`curl -k -X POST "<url>"`). The shared host's certificate doesn't match its hostname; the owner has confirmed the server is fine and this is standard for the setup. **Success is HTTP 204**; anything else means the deploy wasn't triggered.
2. **Run database migrations:** request https://neverer.uk/update.php and check that its output ends with "Upgrade complete" or "Your database is up-to-date". It applies any new `/* VERSION N */` blocks from `sql/db-updates.sql`. If it reports an error, stop and tell the owner: the database may be part-migrated.

Do this only after the owner has asked for `main` to be pushed or deployed; it changes the live site.

---

## Coding Conventions

- PHP namespaces match directory structure under `class/` (e.g. `Crosswords\PlacedClue`)
- No framework — custom MVC-lite pattern
- AJAX responses: `die(json_encode(...))` — always die after output
- Errors in AJAX: `throw_error($msg)` — logs and dies with `{"errors": ...}`
- JS uses jQuery + Bootstrap 5 modals; no build step
- Comments are sparse — only add where genuinely clarifying
- Do not add new libraries unless absolutely necessary

---

## Notes for Agents

- Always check `sql/db-updates.sql` before modifying DB schema — append new versioned `/* VERSION N */` blocks, never edit old ones
- When saving `TomeClue`, always use `$tc->save(true)` to handle duplicates gracefully
- The clue forms' "Save word" / "Save clue" boxes (`save-tome-entry` / `save-tome-clue`) go through `save_to_dictionary()` in `ajax/placed_clue.php`. "Save word" adds a complete answer to the user's default dictionary as a `TomeEntry` (`TomeEntry::addIfMissing`); "Save clue" adds a `TomeClue` if clue text was entered. Ticking "Save clue" ticks "Save word"; "Save word" is disabled (and so not posted) while the answer is already in the default dictionary, checked in the browser cache via `dictionary.isInTome`. The response's `dictionary_additions` is pushed straight into the browser's IndexedDB cache (`dictionary.addToLocalDictionary`), so the word counts before the next sync
- Don't hydrate `TomeEntry` rows with `find()`/`findFirst()` in code paths that output JSON. The table's `a`–`z` letter-count columns aren't declared properties, so PHP 8.2+ prints deprecation warnings that would corrupt the response. Use a plain PDO query
- `place_number` is auto-managed by `setClueNumbers()` — do not set it manually
- The `expose()` method is used for all AJAX JSON output — be careful adding properties to model classes as they will be exposed
- The solve page (`crossword_solve.php`) intentionally has no symmetry warning UI — do not add it there
- Session stores serialized `User` object in `$_SESSION['USER']`
