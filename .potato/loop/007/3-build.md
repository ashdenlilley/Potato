# Build: a file moved with a plain `mv` is paired as a move, on a throwaway copy of the index

## What changed

- **`hooks/lib/git.js`**
  - `withMoveIndex(root, base, created, fn)` calls `fn(env)`, where `env` points git at a copy of the index in which the `created` paths are intent-to-add.
    - It finds the index with `rev-parse --git-path index` and copies it into a fresh `mkdtemp` directory.
    - It runs `git -c core.splitIndex=false --literal-pathspecs add --intent-to-add --pathspec-from-file=- --pathspec-file-nul`, with the paths on stdin.
    - It removes the directory in `finally`.
    - It calls `fn(null)`, which is today's behaviour, when no tracked file was deleted since base (one `diff --name-only --diff-filter=D --relative`), when nothing was created, or when any step fails.
  - `createdFiles(root, state)` lists the untracked files not in `baseline.dirty`. A file that was already there when the session started is never a candidate (objection 1).
  - `git()` takes an optional `env` and `input`.
  - `changedSince`, `renamedFrom` and `sessionChanges` take `env` and use it for their diff only.
  - The `??` loop in `changedSince` no longer overwrites a path the diff already paired (objection 4).
- **`hooks/lib/rules.js`** (still built-ins only):
  - `git()` takes an optional `env`.
  - `addedLines` and `newSuppressions` take it from `scanFiles`' `opts.env`.
  - `scanFiles` passes `env` only for files in `renames`. A new file that is not a move reads as all new without a diff, so the cost for new files stays what it was.
- **`hooks/potato-gate.js`:** `sessionChanges` and `scanFiles` run inside `withMoveIndex(root, base, createdFiles(...))`. The renames map, the "tests deleted" check and the notes then see a plain move as `R`.
- **`hooks/potato-sense.js`:** when the first scan has hits, it pairs the edited file only. It does so only if the session created that file; the lookup otherwise works as before.
- **Release:** 0.6.8 in `package.json` and `.claude-plugin/plugin.json`. The CHANGELOG entry names what is still open (objection 5).
- **`tests/moves.test.js`**, new, with 6 end-to-end tests that run the real hooks:
  1. **Old lines and suppressions:** a plain `mv` plus an edit, for both a custom rule and an old `eslint-disable-line`, in a file named `pages/[id].js` and in one with an ordinary name. Sense is silent and the gate is green. In the same test:
     - With `core.splitIndex=true` and the index split, the `.git` listing, the index's bytes and `git status` are identical before and after.
     - `TMP`/`TEMP`/`TMPDIR` point at the test's own directory, which is empty afterwards.
     - A new `var` with a new suppression is named on line 4 only, by sense and by the gate.
  2. **New files stay new:** a new file is all new with nothing deleted, and still all new beside an unrelated, dissimilar deletion.
  3. **Strict mode:**
     - A test moved with a plain `mv` is not "tests deleted".
     - A test removed beside a `.orig` copy that was there before the session is still "tests deleted".
     - It is still "tests deleted" after a new file named `tests/a.test.js.[o]rig` is added, a name that matches the `.orig` when read as a pattern.
  4. **Paths on stdin:** 200 new files whose paths total about 39,000 characters (more than a Windows command line holds) sit beside a move, and the move is still paired.
  5. **Fallback:** the temporary directory cannot be created (`TMP` is a file), so the move reads as delete plus new: the gate is red on the old line and does not crash.
  6. **Subdirectory layout:** a file moved into `pkg/` from outside it is new, and a move within `pkg/` is paired.

## Verified

- **The reproductions now pass.**
  - `plainmv-repro.js`: sense `null`; Stop `potato ✓ unit … +3 source`.
  - `plainmv-probe.js`: strict Stop `potato ✓ unit … +2 test lines`, with no "tests deleted".
- **Against the old hooks** (`git stash push -- hooks`): tests 1, 3, 4 and 6 fail. Tests 2 and 5 pass, because they guard existing behaviour.
- **Mutation** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate7.js`): each of these defects, put back one at a time, made at least one test fail (10 of 10):
  - the `baseline.dirty` exclusion removed;
  - `--literal-pathspecs` removed;
  - `core.splitIndex=false` removed;
  - no `env` passed to `rules.js`;
  - `??` overwriting the R row;
  - paths passed on the command line instead of stdin;
  - the helper disabled;
  - no cleanup of the temporary directory;
  - sense without `env`;
  - `changedSince` without `env`.

  The sources were restored after each run (`git diff --stat` showed only the intended changes).
- **Two fixes made while building:**
  - The first `--literal-pathspecs` mutation went uncaught. Git also matches a bracketed name literally, so `[id]` alone did not show the difference. The `[o]rig` case in test 3 now does.
  - The first command-line test (3,500 files) took minutes, because the gate already spends one git call per untracked file. Under the temporary index, new files would have read as tracked and cost a second call each. `scanFiles` now passes `env` only for moved files, and the test uses 200 long paths instead (15 s).
- **`npm run lint`:** clean.
- **`npm test`:** 159 tests, 158 pass, 0 fail, 1 skipped (the existing skip). The whole suite runs under the hostile git config.

## Not done or not verified

- `potato check` (`bin/potato`) still reads a plainly moved, uncommitted file as new. The CHANGELOG says so. The CI runner sees committed files, so git pairs them there.
- A moved test that also lost assertions is not flagged (`notes.js` checks only `M`), the same as for `git mv`.
- Not checked:
  - sparse-index checkouts;
  - a copy racing a concurrent write of the index;
  - linked worktrees (`--git-path` should resolve them, but no test covers it);
  - Linux and macOS.
