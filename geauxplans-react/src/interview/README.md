# Interview question lists

Each GeauxPlans interview page is a JSON file in `pages/` (`pages/<page key>.json`,
registered in `pages/index.ts`). Reading those files recreates the interview as it
was: every question, its wording, order, sections, when it shows, where its answer is
stored, what it starts as, and what is checked before the client moves on.

| File | What it holds |
|------|---------------|
| `interview.json` | The interview as a whole: each plan's pages in order, progress-bar names, step numbering, answers no page asks, answers the plan sets (married) |
| `pages/*.json` | The question lists, one per page |
| `engine.ts` | The list format (types) and the rules: conditions, `{tokens}`, writing answers, adding/removing entries, starting answers, checks |
| `QuestionPage.tsx` | Draws a list with the same Bootstrap markup the hand-written pages used |
| `sources.ts` | Named pieces lists refer to: `VARS` ({tokens}), `SOURCES` (answer lists for dropdowns), `EFFECTS` (follow-ups after an answer), `ROWS` (display lines) |
| `lists.ts` | Fixed lists (states, parishes, suffixes...) and phone/digit formatting |
| `interview.ts` | Reads interview.json: `stepNumber`, `pageName`, `applyPlanAnswers`, `startingAnswers` |
| `formData.ts` | The answer shapes, `initialFormData` and `createEmptyParty` (both built from the lists), a full sample interview |
| `legacy/` | Test-only copies of the old hand-written pages, checks and starting answers |
| `pages.parity.test.tsx` | Draws every list page next to its old page on every plan and answer set; same markup, same errors, same starting answers |

## Format in short

A page: `{ page, title, answers?, derived?, checks?, blocks }`.

- **Fields** are dotted paths into the answers (`fpoa.successor_agents`). Inside a
  `repeat`, `@.x` is "x of this entry", `@@.x` the entry one level up. `ui.x` is
  screen-only state (`ui.hasOtherParties`, `ui.collapsed.<key>`), never saved.
- **Conditions** (`showIf`, check `when`): name a subject — `field`, `count` (list
  length), `sum` (`a.*.b` total), `flag` (plan facts: `twoPerson`, `isPOA`,
  `isPOA2Person`, `isTrust`, `isWill`, `isWill2Person`, `isMinorChild`) — and compare:
  `equals`, `notEquals`, `in`, `empty`, `truthy`, `matches`, `min`, `max`. Combine with
  `all`, `any`, `not`; test list entries with `some`/`every` + `where`.
- **Wording** (`Inline`): a string with `**bold**`, `*italic*`, `***both***` and
  `{tokens}` — `{step}`, `{client}`, `{spouse}`, `{=path}` (an answer),
  `{name:path}`, `{fullName:path}`, `{partyName:@}`, `{ordinal}`, `{number}`,
  `{ordinalOf:path}`, `{parishWord:path}`… — each may have a `|fallback`. An element is
  `{ tag, className, text }` (an `el` block may add fixed `attrs`); leave out `tag` for wording that only shows `showIf`.
  Arrays join pieces.
- **Blocks**: `heading`, `text`, `divider`, `group`, `el` (any element), `list`,
  `card` (optional `collapse` key), `alert`, `button` (`add`, `remove`, `goTo`, `set`,
  `toggle`, `run` a named effect), `error`, `repeat`, `rows` (display lines from a named `ROWS`
  list, `@.x` reads the line), and the questions `input`, `textarea`, `select`,
  `county`, `radio`, `checkbox`, `checkboxes`.
- **Dropdown choices**: fixed `{ value, label, showIf }` or `{ from: "<source>", arg }`.
  `unique: [paths]` hides a choice already picked elsewhere (except this one's own).
- **Shown while blank**: a select/radio's `blankAs` is the answer it shows while the stored one
  is blank (the old `value || 'No'`); nothing is written until the client answers.
- **Starting answers**: a question's `default`; a `repeat`'s `default` (usually `[]`)
  and `newItem` (the blank entry its add button appends; `{now}` → a time stamp);
  page `answers` for answers with no question on screen, plus interview.json `answers`.
  `initialFormData` is built from them.
- **Loading saved answers** (`mergeSaved`): objects merge field by field, lists and
  plain answers replace, missing/null keep the starting answer. Checkbox picks a list
  no longer offers are dropped (`dropRetiredChoices`).
- **After a write**: the question's `onSet` effects run (`copy` answers in, or `run` a
  named effect), then the page's `derived` answers are brought up to date.
- **Checks**: `{ error, when, message }`, run in order; a later one on the same
  `error` replaces an earlier one.

## Moving a page

1. Write `pages/<key>.json` and add it to `pages/index.ts`.
2. In `POAForm.tsx`, make the page's render function `renderListPage(PAGES.<key>, '<key>')`
   and delete its block from `validatePage` (list pages run their own checks).
3. Add answer sets that reach every branch of the page to `BY_PAGE` in
   `pages.parity.test.tsx`; the test must pass on every plan.
