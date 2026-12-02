# Audit: a plainly moved file is paired as a move, and a move still counts at the path it leaves

The `potato:reviewer` read `git diff 8ac9a4fe4a3f` plus the untracked files. To compare behaviour, it ran the hooks from a `git archive` of the base and from a copy of the current tree. It reported one blocker and three should-fix findings. I fixed all four parts except the temp-file leak on a killed hook, which is left below.

## Findings and what was done

1. **Blocker: moving a protected config or a test file away with a plain `mv` was no longer reported.**
   - `configChanged` and `testsDeleted` in `hooks/potato-gate.js` looked only at `c.path`.
   - Once the move was paired as `R`, the old path was never checked. Three moves passed green in strict mode:
     - `mv .potato/rules.json .potato/rules.off.json`, which turns every rule off. A new `var` then went unreported.
     - `mv .github/workflows/ci.yml .github/ci.yml.off`.
     - `mv tests/a.test.js archive/a.js`.
   - The same gap already existed for `git mv`. This change would have extended it to the way agents usually move files.
   - **Fixed:**
     - An `R` row whose `from` is protected is a change to `from`.
     - An `R` row whose `from` is a test and whose new path is not one is a deletion of `from`.
   - **Test:** `tests/moves.test.js`, "a protected file or a test moved away…". It covers both config moves in strict mode, and the test move by `mv` and by `git mv`.
2. **Should-fix: the "source files deleted" and "left behind" notes disappeared for a plain move** (`mv src/a.js src/a.js.bak`).
   - **Fixed** in `hooks/lib/notes.js`:
     - A source file moved to a path that is not source counts as deleted.
     - A move to a leftover name (`*.bak`, `*.orig`, and so on) is left behind.
   - **Test:** the same test, last part.
3. **Should-fix: intent-to-add wrote the empty blob into the user's `.git/objects`.** That contradicted "your index and `.git` are never written".
   - **Fixed:** the temporary-index environment now also sets `GIT_OBJECT_DIRECTORY` to the temporary directory, with `GIT_ALTERNATE_OBJECT_DIRECTORIES` pointing at the repository's objects. Both paths come from the same `rev-parse --git-path` call.
   - The test's `snapshot()` now lists `.git/objects` recursively.
   - The `git.js` comment and the CHANGELOG now say that nothing in `.git` is written.
4. **Should-fix (small): the per-edit hook did a full `git status -uall` on every hit.**
   - **Fixed:** `createdFiles(root, state, rel)` now asks about that one path, with `ls-files --error-unmatch`.
   - **Test:** an untracked file from before the session is never paired, in the per-edit hook as in the gate. Without that test the mutation went uncaught.
   - **Left:** the temporary directory can leak if the hook is killed before `finally` runs. See below.

## Verification

- **Mutation:** each audit fix, undone one at a time, made a test fail (6 of 6). The scratch script is `C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate7.js`, with the "audit:" entries. The undone fixes were:
  - config `from` ignored;
  - test `from` ignored;
  - the R row left out of the "deleted" note;
  - the R row left out of the "left behind" note;
  - objects written to `.git`;
  - the per-edit hook's created-file check.

  The sources were restored after each run (`git diff --stat` showed only the intended changes).
- The build's 10 mutations still apply to the same code.
- **`npm run lint`:** clean.
- **`npm test`:** 161 tests, 160 pass, 0 fail, 1 skipped (the existing skip). This includes 8 tests in `tests/moves.test.js`.
- **The reviewer independently confirmed:**
  - `GIT_INDEX_FILE` does not reach the project's own checks.
  - The fallback when the temporary directory cannot be made does not crash.
  - `--git-path` resolves from a subdirectory root.
  - The split index is not written.
  - A `.orig` copy that was untracked before the session is still excluded.

## Left for the next cycle

- **The temporary index can leak.** If the hook is killed by its timeout, the copy of the index, which lists every tracked path, stays in the OS temp directory.
  - A sweep of stale `potato-index-*` directories at the start of `withMoveIndex` would close it.
  - Untested.
- **The per-edit hook compares paths case-sensitively on Windows.** If the editor's path and git's spelling differ only in case, the file is not paired, and it fails closed as before.
  - Not verified.
- **Still open from this cycle's CHANGELOG:**
  - A moved test that also lost assertions is not flagged.
  - `potato check` still reads a plainly moved, uncommitted file as new.
- **Still open from earlier cycles:**
  - An invalid `POTATO_MODE` falls back without a word.
  - Session state across upgrades.
  - C-quoted non-ASCII paths in `numstat`, `notes`, `map` and `lintgaps`.
  - The sense hook ignoring `scan.error`.
  - A guard parse check on config edits.
  - The `potato check` count line.
  - The plugin icon, which is for the human.
- **Not checked:**
  - sparse-index checkouts;
  - linked worktrees;
  - fsmonitor and untracked-cache;
  - an untracked embedded repository making `add -N` fail, which turns pairing off and fails closed;
  - timing on a large index;
  - Linux and macOS.
