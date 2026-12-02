# Research: a test that is moved and loses assertions gets no "assertions changed" note

## The problem

When the session removes or rewrites an assertion in an existing test, the Stop gate tells the human: "assertions changed or removed in existing tests: … Worth your eye." This is potato's only signal that a test was weakened rather than fixed. It matters most in unattended (strict) runs, where the human reads the gate's summary instead of the diff.

That signal looks only at tests edited in place (`code === 'M'`). A test that is moved and then weakened gets nothing, whether it was moved with `git mv` or a plain `mv`.

Cycle 7 made this matter more:
- **Before cycle 7**, in strict mode a plainly moved test blocked as "tests deleted". That was a false alarm for a pure move, but it did stop "move it and gut it".
- **Cycle 7** removed that false alarm, correctly. Moving and gutting now passes with no word at all.

Cycle 7's challenge (objection 5), its CHANGELOG entry ("Still open") and its audit's "Left for the next cycle" all name this gap.

## Evidence

- **`hooks/lib/notes.js:45`**: `changedExpectations(…, code.filter((c) => c.code === 'M' && isTest(c.path)) …)`. Only edits in place are diffed.
- **`hooks/lib/notes.js:28-37`**: `changedExpectations` runs `git diff --no-renames … -- <files>`. Even given a moved file, it would compare against nothing at the new path. An untracked, plainly moved file is not in a diff against base at all.
- **Reproduction** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c8-movedtest.js`). It takes a test with two `assert.equal` lines, removes one, and stops:

  | How the test changed | gate mode | strict mode |
  |---|---|---|
  | edited in place | "assertions changed or removed in existing tests: tests/a.test.js" | the same |
  | `git mv` to `tests/b.test.js` | `potato ✓ unit · +0 source, +3 test lines in 1 file` (no note) | the same |
  | plain `mv` to `tests/b.test.js` | `potato ✓ unit · +0 source, +3 test lines in 1 file` (no note) | the same |

## The change

In `hooks/lib/notes.js` `collect`, also check moved tests: rows with code `R` where `from` and `path` are both tests. A test moved to a non-test path is already "tests deleted" (cycle 7 audit).

For each such row, compare the expectation lines (`EXPECTED`) of the base version, `git show <base>:./<from>`, with those of the current file, as a multiset of trimmed lines. Any expectation line of the old file that has no counterpart in the new one has been changed or removed. Such files join the same "assertions changed or removed in existing tests" note.

Why compare text rather than diff with `-M`:
- **It needs no temporary index.** A plainly moved file is untracked, and the note is built after the gate's `withMoveIndex` call has returned.
- **It works the same for `git mv` and plain `mv`.**
- **It follows a pattern potato already uses.** `newSuppressions` counts in the same way, so moving a line within the file is not a change.

Fixed costs:
- One `git show` per moved test file. Moves are rare, and the list is capped like the existing one.
- No change to blocking. This is a note, like the edit-in-place case.

**Not in scope:**
- The size line counts a moved file as all added ("+3 test lines" for a pure move), because `addedByKind` uses `--no-renames`. It is the same class of problem, but it is a separate change to `git.js`. It goes on the "left" list.

## Verification

- **New end-to-end gate tests** in `tests/gate-extras.test.js`, next to the existing assertion-note test at line 137:
  - A test moved with `git mv` and stripped of one assertion gets the note naming the new path. This fails today.
  - The same with a plain `mv`. This fails today.
  - A pure move, with no change or with assertions only reordered or re-indented, gets no note.
  - A moved test with an assertion added and none removed gets no note.
- **Mutation:** drop the `R` rows, compare untrimmed lines, and compare as sets instead of multisets. One assertion line is duplicated in the fixture, so one copy can be removed. A test must fail each time.
- **`npm run lint` and `npm test`**, under the hostile git config.
