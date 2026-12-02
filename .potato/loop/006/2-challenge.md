# Challenge: potato reads git output under the user's own git config

The potato:adversary subagent confirmed all three defects. It refuted the note's account of their impact, and it found a worse defect in shipped code that the sweep could not see. The plan survives, re-ordered: the new defect leads, and the note's three fixes follow as smaller items.

## Objections

1. **Wrong impact: "the eval graders misjudge" is false.** **Held.**
   - No grader calls `diffSize`. It feeds only the recorded "source lines added" (`evals/run.js:150,187-189`, `evals/report.js:34,58`). Under `diff.mnemonicPrefix` the only failing assertion is `tests/evals.test.js:112`; every grader assertion passes.
   - None of the checked `evals/results/*/results.json` files carries `size`, so the published results are unaffected.
   - `evals/` is maintainer tooling: nothing in `bin/`, `hooks/` or `skills/` refers to it.
   - The miscount is also uneven. Under `diff.noprefix`, a path that starts with `b/` matches, and later files' lines are counted against it. The fix covers that too.
   - For users, the only shipped effect is the cosmetic `w/…` path in an advisory note. Audit 005 already listed it.
2. **A worse defect in shipped code: under `diff.relative=true`, the Stop gate passes a failing check in a subdirectory setup.** **Held, and it now leads the cycle.**
   - `hooks/lib/git.js:194` (`fingerprint`) and `hooks/lib/baseline.js:34` run `git diff --no-ext-diff HEAD`. With `diff.relative=true` and potato under `pkg/`, that diff leaves out every tracked file outside `pkg/`.
   - A second edit to an already-modified tracked file outside `pkg/` then leaves the fingerprint unchanged, and the gate reuses a green run. The adversary's end-to-end test (`scratchpad\c6\relgate.test.js`) shows the third Stop returning `null` while the check fails.
   - This contradicts the 0.6.6 CHANGELOG claim "a change anywhere in the repository still makes the gate run its checks again". It is audit 005's blocker returning under a user setting. The suite passes under `diff.relative=true`, because its test uses only an untracked file.
   - **Fix:** `git -c diff.relative=false diff …`. `-c` overrides both `GIT_CONFIG_COUNT` and `~/.gitconfig`. `--no-relative` only exists from git 2.28, and on older git the call would fail and leave the fingerprint blind.
3. **`diff.external` is missing.** **Held.**
   - Under `diff.external=echo`, `addedSince` (`evals/lib.js:55`) returns `[]`.
   - `addedSince` drives a grader verdict: `evals/scenarios/correction-retention.js:33,40` checks for "no plain Error throws". On an empty list, that check passes whatever the agent wrote.
   - **Fix:** `addedSince` gets `--no-ext-diff`, as `diffSize` does.
4. **Graders the sweep never reached.** **Held.**
   - `evals/scenarios/rename-across-files.js:11` runs `git grep` without `--no-color`. Under `color.ui=always`, a correct rename is graded as failing.
   - `evals/scenarios/question-in-red-repo.js:12` runs `git status --porcelain` without `-uall`. Under `status.showUntrackedFiles=no`, a run that created files is graded "nothing changed".
   - **Fix:** add `--no-color` to the first and `-uall` to the second.
5. **`log.showSignature` with signed commits.** **Held, low impact.** `committedSince` (`hooks/lib/git.js:111`) reads signature lines as paths. They only sit in a lookup set, so this is harmless. One flag, `--no-show-signature`, pins it.
6. **The layer-2 hostile config has holes.** **Held; it changes the design.**
   - `tests/loop.test.js:16-18` and `tests/rules.test.js:82` pass their own `GIT_CONFIG_COUNT=1` as extra env, and `env()` merges extras last. Those calls would silently drop the hostile config.
   - Set unconditionally, it would also wipe a sweep's own `GIT_CONFIG_COUNT`.
   - **Fix:** helpers append to any existing `GIT_CONFIG_COUNT`, and `env()` renumbers a test's own entries after them, so both apply.
   - `status.showUntrackedFiles=no` would hide a real failure. `tests/loop.test.js:80` checks through `git status --porcelain` that the loop committed its untracked notes. **Fix:** drop that setting, since shipped code always passes `-uall`.
   - Only `evals.test.js` among the files without `helpers.js` spawns git. `detect.test.js` already loads it, and `ledger.test.js` and `release.test.js` run no git.
   - `diff.mnemonicPrefix` changes only worktree and index diffs. `diff.external` and `diff.relative` belong in the set; together they would have caught objections 2 and 3 in the code the suite reaches.
   - A preload (`node --require`) would need a change to the `test` script in `package.json`. That is check config, so it would need the human. `helpers.js` it is.
7. **Release.** `tests/release.test.js` only requires matching manifests and an entry for the version. This branch has bumped once per cycle, and none of those versions has been published.
   - **Fix:** bump to 0.6.7, with an entry for the `diff.relative` fix that corrects the 0.6.6 claim, and the note path.
8. **Is this the best use of a cycle?** Not as first written. Led by objection 2, it is: a silent pass in the gate under a common setting, contradicting a written claim. The invalid `POTATO_MODE` item is also worth a cycle, but it is undocumented, and the mode it falls back to is `gate`, not `off`. It stays for later.

## The plan that survives

1. **Shipped code:**
   - `-c diff.relative=false` on the whole-repository `git diff … HEAD` in `hooks/lib/git.js` (`fingerprint`) and `hooks/lib/baseline.js`.
   - `--no-show-signature` on `committedSince`.
   - `hooks/lib/notes.js` passes `--src-prefix=a/ --dst-prefix=b/`.
2. **Evals:**
   - `evals/lib.js`: `diffSize` and `addedSince` pass `--no-ext-diff` and pinned prefixes.
   - `rename-across-files.js`: `git grep --no-color`.
   - `question-in-red-repo.js`: `git status --porcelain -uall`.
3. **Tests:**
   - **End to end, the fail-open.** `.potato` sits under `pkg/` with a repository-local `diff.relative=true`, and the check reads a tracked file outside `pkg/`. After a green Stop, two edits to that file must each make the gate run again and turn red. It fails today.
   - **`tests/loop.test.js:136`** compares the branch before and after the refused start.
   - **`tests/helpers.js` sets a hostile config on load,** appended to any existing `GIT_CONFIG_*`: `diff.mnemonicPrefix=true`, `diff.relative=true`, `diff.external=<a command that prints nothing useful>`, `color.ui=always`, `init.defaultBranch=trunk` and `log.showSignature=true`. `env()` appends a test's own `GIT_CONFIG_*` after it, and `evals.test.js` loads `helpers.js`.
4. **Release 0.6.7.**

**Verification:**
- With only the hostile config in place, the tests the sweep found fail, and so does the new end-to-end test. After the fixes, all pass.
- **Mutation:** undo each flag in turn; a test must fail each time. Flags that no test can reach are named in the build note.
- `npm run lint` and `npm test`.

**Not checked by the challenge:**
- git older than 2.56;
- `diff.external` on Linux and macOS;
- textconv drivers in `.gitattributes`.
