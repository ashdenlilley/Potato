# Challenge: the note for weakened moved tests survives, judged like an edit in place

The `potato:adversary` reran the reproduction and confirmed the gap:
- A test edited in place gets "assertions changed or removed in existing tests".
- A test moved with `git mv` or a plain `mv`, then weakened the same way, gets nothing, in gate mode and in strict mode.

No earlier cycle refuted or ranked this down. Cycle 7 left it open in `007/2-challenge.md` objection 5 and `007/4-audit.md`. The adversary also found nothing more valuable to take on instead (its point 9). It raised five objections that change the plan, and none that refutes it.

## Objections

1. **Held: one reason given for the approach was wrong.**
   - The note said a text comparison "needs no temporary index because the note is built after `withMoveIndex` returns". But `collect` could be called inside the callback, using `addedLines`' move-aware diff.
   - Adding `-M` to `changedExpectations` alone is not enough. An unpaired pair prints a `+++ /dev/null` section, which `notes.js:33` would record as a changed file.
   - **Plan change:** none to the approach. Comparing the text of `git show base:./from` with the current file is still the simplest choice: it needs no temporary index passed around and handles `git mv` and plain `mv` alike. The comparison to `newSuppressions` was loose, though, so this note does not repeat it.
   - Confirmed: `mine` keeps its `R` rows after the callback (`hooks/potato-gate.js:105,114,123`), and the "tests deleted" check already relies on the same rows.
2. **Held: moves would be judged more leniently than edits in place.**
   - In place, any removed line that looks like an assertion counts, including one that was only re-indented (`notes.js:32-34`).
   - The research proposed trimming whole lines, which would let a re-indented assertion in a moved file pass quietly.
   - **Plan change:** judge moves like edits in place. An expectation line of the old file counts as changed or removed when the new file has no line identical to it. Only trailing whitespace and the `\r` of CRLF are ignored. Lines are compared as a multiset, so removing one of two identical assertions counts.
   - Reordering lines within the moved file stays quiet. An in-place diff might report a reordering, so this one difference remains, and it errs toward fewer false alarms.
3. **Held: an unreadable file would cause a false note.**
   - `rules.readText` returns `''` for files over 2 MB or with binary content (`hooks/lib/rules.js:196`). Every old assertion would then look removed.
   - **Plan change:** skip a moved test whose current text reads as empty, as `newSuppressions` does (`rules.js:273`). Also skip one whose base version cannot be shown.
4. **Held: a small test that is heavily re-indented is no longer a move to git.**
   - Below 50% similarity, git reports a delete plus an add, so the gate says "tests deleted" (`potato-gate.js:135`). That is already reported.
   - **Plan change:** with objection 2 the plan no longer needs a "re-indented gets no note" test. Every fixture is kept large enough that git pairs it, at well over 50% similarity.
5. **Held in part: the verification was incomplete.**
   - **Added:**
     - a moved test whose current file is binary gets no note;
     - a committed `git mv` plus weakening still gets the note, because the row comes from the base..worktree diff;
     - the subdirectory layout (potato in `pkg/`): a moved, weakened test gets the note, named relative to `pkg/`.
   - **Not added:** a test split in two files. It would only pin a false alarm the in-place check shares; it goes on the "left" list.
   - The proposed mutations (no `R` rows, set instead of multiset) still have tests that catch them. The "untrimmed" mutation is replaced by: ignore CRLF, which a CRLF fixture with a plain move must catch.

The adversary found no problem with:
- the copy case (`C` rows become `A`, `git.js:88`);
- the subdirectory paths;
- deferring the size line (`addedByKind --no-renames`), which inflates a count but never hides a weakened test.

## The plan that survives

1. In `hooks/lib/notes.js`, add `movedExpectations(root, base, moves)`.
   - It takes `R` rows where both `from` and `path` are tests and the path is code.
   - For each row it reads `git show <base>:./<from>` and `rules.readText(root, path)`, skipping the row when either is unavailable or empty.
   - It returns the paths that have an old `EXPECTED` line with no identical counterpart in the new text. Lines are compared after trailing whitespace is trimmed, counted as a multiset, and the list is capped like the in-place one.
2. `collect` adds those paths to the same "assertions changed or removed in existing tests" note.
3. Release 0.6.9, with a CHANGELOG entry.

## Verification that survives

- **End-to-end gate tests** in `tests/gate-extras.test.js`, each with a fixture of about eight assertion lines so git pairs the move:
  - `git mv` plus one assertion removed gets the note, naming the new path. Fails today.
  - Plain `mv` plus one assertion removed gets the note. Fails today.
  - Plain `mv` with one of two identical assertions removed gets the note (multiset).
  - A pure plain `mv` gets no note. So does a moved test with an assertion added and none removed.
  - A CRLF fixture moved with plain `mv`, unchanged, gets no note.
  - A moved test whose current file is binary gets no note.
  - A committed `git mv` plus weakening gets the note.
  - In the subdirectory layout, the note names the path relative to `pkg/`.
- **Mutation:** a test must fail when each of these is done in turn:
  - drop the `R` rows;
  - compare as a set;
  - stop ignoring CRLF;
  - drop the empty-text skip.
- **Then:** `npm run lint` and `npm test`.
