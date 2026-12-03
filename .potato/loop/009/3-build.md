# Build: a moved file counts the lines changed in it, by git's own count

## What changed

- **`hooks/lib/git.js`**
  - New `moveStats(root, base, moves, env)`. `moves` maps a new path to its old one.
    - It runs one `git --literal-pathspecs diff --numstat -z -M --relative <base> -- <from> <to> …`, under `env` when one is given.
    - It reads the rename rows (`added\tdeleted\t\0from\0to\0`) into a map from new path to `{ added, deleted }`. Binary `-` counts as 0, and rows that are not renames are ignored.
    - A move git does not pair under this pathspec gets no entry, and that path is then counted as it is today. With no moves, it makes no git call.
  - `changedLineCount(root, base, paths, moved)` and `addedByKind(root, base, paths, kind, moved)`:
    - A path in `moved` counts `added + deleted` in the review count, and `added` in the size line.
    - Such a path is left out of the per-path numstat and the untracked-file loop.
    - Without `moved`, behaviour is unchanged.
- **`hooks/potato-gate.js`**
  - Inside the existing `withMoveIndex` callback it sets `moved = git.moveStats(root, base, renames, env)`, so a plain `mv` is paired too.
  - It passes `moved` to the review count and to the size line.
- **`bin/potato` `cmdSize`:** passes `moveStats` without `env`, which pairs a `git mv`. A plain `mv` is still a new file there, and the comment and CHANGELOG say so.
- **`tests/moves.test.js`:** a new end-to-end test, "size: a moved file counts the lines changed in it…". It uses a 450-line file:
  - one line changed after `git mv`, after a plain `mv`, and after a committed move: `+1 source, +0 test lines in 1 file`, and no review prompt;
  - with `core.autocrlf true` pinned and the moved file written with CRLF: `+1 source`;
  - all 450 lines reversed after `git mv`: the review prompt fires;
  - `suggestAtLines: 50` with 30 lines rewritten after `git mv`: "large change (60 lines)";
  - a new 450-line file (no move): still prompts;
  - `potato size` after `git mv`: `+1 source lines`;
  - in the subdirectory layout, a move within `pkg/`: `+1 source`.
- **Release:** 0.6.10 in `package.json` and `.claude-plugin/plugin.json`, with a CHANGELOG entry.

## Verified

- **The reproduction** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c9-bigmove.js`) gives `+1 source` with no review prompt for the edit in place, `git mv` and plain `mv`. Before the change, both moves blocked with "large change (450/451 lines)".
- **Mutation** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate9.js`): all 6 caught. The sources were restored after each run (`git diff --stat` showed only the intended changes). The defects put back were:
  - the gate's review count without `moved`;
  - the gate's size line without `moved`;
  - `potato size` without `moved`;
  - only added lines in the review count;
  - no temporary index, so a plain `mv` is unpaired;
  - the moved path counted again in the per-path numstat and untracked-file loop.
- **`npm run lint`:** clean.
- **`npm test`:** 163 tests, 162 pass, 0 fail, 1 skipped (the existing skip).

## Not done or not verified

- **Plain `mv` in `potato size`:** a plain `mv` still counts as a new file there, as it does in `potato check`.
- **Large directory moves:** moves past git's `diff.renameLimit` are not paired by git and count as today. Not tested.
- **Not run:** Linux and macOS.
