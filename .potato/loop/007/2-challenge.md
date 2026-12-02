# Challenge: pairing plainly moved files survives, narrowed and made fail-safe

The `potato:adversary` reran both reproductions and confirmed the defect. It found the defect is wider than the note says, and found no earlier cycle that argued against fixing it. It raised six objections. All six held and change the plan. None refutes it. I checked the code lines it cited myself:
- `hooks/lib/git.js:49` and `:93`;
- `sessionChanges` at `git.js:120-127`;
- `hooks/lib/notes.js:45`;
- `hooks/lib/rules.js:273`.

## Wider than the note said: suppressions

No custom rule is needed. A plain `mv` of a file that already carries `// eslint-disable-line` turns the gate red with `[no-new-suppression]`. `newSuppressions` (`rules.js:273`) runs `git show base:./<new path>`, which fails, so the "before" count is 0. Once the move is paired, that function needs only `from`, which it already accepts (`o.from`). Adversary probe: `C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c7\probe4.js`.

## Objections

1. **Held, and the most serious: an untracked file left from before the session could take over the pairing and hide a real test deletion in strict mode.**
   - Setup: `tests/a.test.js.orig` is untracked before the session (left by a merge tool), and the agent runs `rm tests/a.test.js`.
   - Git pairs the two as `R100`. The R row's path is in `baseline.dirty`, so `sessionChanges` (`git.js:126`) drops it as preexisting, and the D row no longer exists. The deletion would go unreported. It is reported today.
   - **Plan change:** mark intent-to-add only untracked paths that are *not* in `baseline.dirty`. Then that `.orig` file cannot be paired.
   - **Test:** this exact case keeps saying "tests deleted".
2. **Held: cost, and argument length on Windows.**
   - Test repo: 30,000 tracked files and 4,001 untracked.
   - `git add -N -- <paths>` failed with `ENAMETOOLONG`. Through `--pathspec-from-file` it took about 4 s, plus 2.5 s for `diff -M`.
   - **Plan change:**
     - Candidates are untracked paths created this session (objection 1), and only when the same diff shows a deleted tracked path.
     - Paths go through `--pathspec-from-file=- --pathspec-file-nul` with `--literal-pathspecs`. Otherwise `pages/[id].js` is a pattern.
   - The cost then falls on a session that both deletes and creates files, and grows with the files it creates, not with the repository.
3. **Held: with `core.splitIndex=true`, `add -N` against a temporary index writes a new `sharedindex.*` into the user's `.git`.**
   - **Plan change:** run every temporary-index call with `-c core.splitIndex=false`.
   - **Test:** checks the `.git` directory listing and the real index's hash, not only `git status`.
4. **Held: setting `GIT_INDEX_FILE` in `process.env` breaks things.** Three problems:
   - `status()` would see a worktree-side rename (`" R"`), and `git.js:49` would misparse it.
   - The fingerprint would change.
   - `checks.js` would pass the variable on to the project's own lint and tests.

   **Plan change:** the index reaches only the git calls that need it, through an explicit `env` option.
   - `rules.js`'s `git()` gains an optional environment for `addedLines`. It is still built-ins only.
   - `git.js` takes the same `env` in its own `git()`.

   **Also held:** `changedSince` (`git.js:93`) overwrites every `??` row with `{code:'A'}`. The paired rows must survive that line, so it changes too.
5. **Held: the gap for weakened tests moves.**
   - `notes.js:45` checks changed assertions only for code `M`.
   - Today a plainly moved test that also lost assertions blocks as "tests deleted". After the change it is silent, as a `git mv` is today.
   - **Plan change:** none in code this cycle. The gap is the same one `git mv` already has, and closing it is a separate change to `notes.js`. The CHANGELOG and the build note will say so plainly, and it goes on the "left" list.
6. **Held (inference): copying the index can fail.** On Windows the copy can fail while git is replacing the index.
   - **Plan change:** the helper catches every failure, removes its temporary file in `finally`, and falls back to today's pairing. That fallback fails closed: the move reads as delete plus new, as now.
   - **Test:** an unreadable or missing temporary location makes the hooks behave exactly as before the change.

## What the adversary confirmed holds

- A temporary copy of the index plus intent-to-add is the only way to get git's own `-M` pairing for untracked files without writing the user's index. Two alternatives fall short:
  - `git read-tree` into a fresh index loses cached stats.
  - `git diff --no-index` cannot pair against a tree.
- Under the temporary index, `git diff -U0 -M base` gives exactly the added line, as cycle 1's code expects.
- It works with a subdirectory root, and `--git-path index` resolves from the subdirectory. A file moved in from outside the root stays `A`.
- One cycle is enough once the candidates are narrowed.

## The plan that survives

1. **`hooks/lib/git.js` `moveIndex(root, base, created)`** builds a temporary index and returns an `env` for it, or `null` when there is nothing to pair or anything fails.
   - It finds the index with `rev-parse --git-path index` and copies it into a fresh `mkdtemp` directory.
   - It runs `git -c core.splitIndex=false --literal-pathspecs add -N --pathspec-from-file=- --pathspec-file-nul` with the created paths on stdin.
   - The caller removes the directory in `finally`; the helper offers a `withMoveIndex(root, base, created, fn)` form so that cleanup cannot be forgotten.
   - `created` is the untracked paths not in `baseline.dirty`, and it is empty unless a tracked path is deleted.
2. **`changedSince(root, base, opts)`** runs its `diff -M` under `opts.env`. The `??` loop no longer overwrites a path the diff already reported as `R`.
3. **`rules.js`**: `addedLines`/`scanFiles` accept `env`. Under it, the moved path is tracked, so the existing cycle 1 path (`-M`, `renames`) applies unchanged. `newSuppressions` gets `from` through `renames`, as it already does for `git mv`.
4. **Gate and sense** pair only when they need to:
   - The gate pairs when the working tree has both a deleted tracked path and a created untracked one.
   - Sense pairs only when the edited file is untracked and the first scan has hits.
   - Both pass `baseline.dirty` to exclude preexisting paths.
5. **Release 0.6.8**, with a CHANGELOG entry that names the remaining gap (objection 5).

## Verification that survives

Every test below fails on today's code where it says so; otherwise it guards a regression.

- **End to end:** a plain `mv` plus a clean edit, for each kind of rule.
  - A custom rule: sense is silent and the gate is green. Fails today.
  - An old suppression: the gate is green. Fails today.
  - A new violation and a new suppression in the moved file are still named, on their own lines.
- **Strict mode:**
  - A test moved with a plain `mv` is not "tests deleted". Fails today.
  - A test that is really removed while an old untracked `.orig` copy sits beside it still reports "tests deleted". Objection 1.
  - A test that is really removed with nothing similar still reports it.
- **New files still block:**
  - a new untracked file with a violation and no deletion anywhere;
  - a new file next to an unrelated, dissimilar deletion;
  - in the subdirectory layout, a file moved in from outside the root.
- **The user's repository is untouched:**
  - Under `core.splitIndex=true`, the `.git` directory listing and the index's bytes are identical before and after each hook. Objection 3.
  - The temporary directory is empty afterwards. The test points `TMP`/`TEMP`/`TMPDIR` at a temporary directory of its own.
- **A path with `[id]`** in its name is paired.
- **Fallback:** with the temporary location unusable, behaviour matches the old code. Objection 6.
- **Mutation:** a test must fail when each of these is undone in turn:
  - the `baseline.dirty` exclusion;
  - `--literal-pathspecs`;
  - `core.splitIndex=false`;
  - the `env` passed to `rules.js`;
  - the `??` overwrite guard.
- **Then:** `npm run lint` and `npm test`, under the hostile git config.

**Dropped from the note:** passing the index through `process.env`; and the claim "costs nothing" when files are both deleted and created.

**Not checked by anyone:** sparse-index checkouts, a copy racing a concurrent index write, and how often agents use plain `mv`.
