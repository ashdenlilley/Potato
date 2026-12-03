# Research: editing many tests under long paths loses the "assertions changed" note on Windows

## The problem

`changedExpectations` puts every edited test file's path on the `git diff` command line, so past Windows' 32,767-character limit the call fails and the note that assertions were removed never appears.

- `hooks/lib/notes.js:32` runs `git diff -U0 … --relative <base> -- ...files.slice(0, 200)`.
- When the paths together pass the limit, `spawnSync` fails with `ENAMETOOLONG`. `git.git` returns empty output, and the loop reads that as "no assertion lines removed".
- `collect` (`hooks/lib/notes.js:73`) then shows no "assertions changed or removed in existing tests" note. The gate's note fails open with no word.
- This is the same defect that cycle 9 fixed in `moveStats`, `changedLineCount` and `addedByKind`. Its audit (`.potato/loop/009/4-audit.md:40`) left this one open. A grep for argv spreads in `hooks/` and `bin/potato` finds no other instance.
- The `.slice(0, 200)` cap is a second, smaller gap: a file past the 200th is never looked at.

## Evidence

The reproduction is `C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c10-repro.js`. It runs in-process against `hooks/lib/notes.js` with 200 committed test files under a path of about 185 characters, and removes the one `expect` line from each.

| Files passed | Paths on the command line | Files flagged |
|---|---|---|
| 200 | 37,199 characters | **0** |
| 120 | — | 120 |
| 1 | — | 1 |

## The change

Run one whole-tree `git diff -U0 … --relative <base>` with no path list, the way cycle 9's `numstat` does.

- Keep only the `+++ b/<path>` sections whose path is in the set of wanted files.
- Drop the 200 cap. `few()` already shortens what is shown.

`git diff` has no `--pathspec-from-file`, so filtering the output in code is the way to keep paths off the command line. The cost is one diff of the session's tracked changes, which the gate already reads in `numstat`.

## Verification

- **A new test in `tests/gate-extras.test.js`,** next to the cycle 8 assertion-note test, in-process against `notes.changedExpectations`. It uses 200 test files under long paths, each losing an assertion, plus one edited test that keeps its assertions.
  - All 200 must be flagged, and the untouched one must not be.
  - On the old code it gives 0.
- **The existing note tests stay green:** the in-place edit, `git mv` and plain `mv`.
- **Mutation:**
  - put the path list back on the command line;
  - drop the want-set filter, so an unrelated test file is flagged;
  - restore the 200 cap.
- **`npm run lint` and `npm test`.**
