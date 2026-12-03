# Build: with potato in a subdirectory, the rules and the config guard work again

## What changed

Every path potato reads from git is now relative to potato's root (the directory that holds `.potato`). Changes outside that root are left out. At the top of a repository nothing changes: the prefix is empty, and `--relative` prints what it printed before.

- **`hooks/lib/git.js`:**
  - **`status(root, opts)`** strips the `rev-parse --show-prefix` prefix and keeps only paths under the root. `git status --porcelain` cannot do this itself.
  - **`opts.whole`** gives the whole repository from its top, for what a commit would take.
  - **`--relative`** on `changedSince`, `renamedFrom`, `committedSince` and the `addedByKind` diff.
  - **Cycle 4's prefix guard in `renamedFrom` is gone.** It is no longer needed, and a move inside the subdirectory is now paired.
  - **`changedLineCount` is left as it was.** It reads only counts, so `--relative` would do nothing (challenge objection 3).
- **`hooks/lib/rules.js`**, the vendored runner (still built-ins only):
  - `addedLines` passes `--relative`, so its `b/` header matches `rel`.
  - `newSuppressions` shows `${base}:./${path}`.
  - `main()` passes `--relative`, so the CI runner reads the files of the subdirectory it is run from.
- **`git show` sites:** `hooks/potato-gate.js` (the `rulesOnlyAdded` read of `rules.json` and the dependency diff) and `bin/potato` (`potato size`) use `${base}:./${path}`.
- **`hooks/lib/notes.js`:** `changedExpectations` passes `--relative`.
- **`hooks/lib/loop.js`:** `start()` checks `git.status(root, { whole: true })`, so staged work outside the root still stops the loop, whose commits take everything (challenge objection 1).
- **Release 0.6.6:**
  - Version bumped in `package.json` and `.claude-plugin/plugin.json`.
  - The `CHANGELOG.md` entry gives the before and after, says that a file moved across the subdirectory boundary reads as added or deleted (so a test file moved out counts as deleted in strict mode), closes the 0.6.5 exclusion, and says to re-run `potato init` for the runner.

## Tests

`tests/subdir.test.js`: six end-to-end tests with `.potato` under `pkg/` and git one level up. They run the real hooks, the real CLI and the real runner.

1. **The Stop gate names `src/a.js:2 [no-var]`:**
   - on an edit made without the per-edit hook, which proves the status strip (objection 6);
   - on a violation committed during the session (objection 4).
2. **`potato check`** exits 1, and **`node .potato/check.js --base <sha>`** exits 1 on a committed violation.
3. **A strict session is blocked with "weakened checks"** when it loosens `.potato/config.json`, and when it takes a rule out of `.potato/rules.json` (objection 2, the site that fails open).
4. **What the base already had is not new, and the human is told what was written:**
   - A dependency version bump is not called a new dependency.
   - An existing `eslint-disable` is not a new suppression.
   - A rule added to `rules.json` is not counted as source.
   - The summary reads `+2 source, +1 test lines in 3 files`.
   - The note names the rewritten assertion in `tests/b.test.js`.
   - `potato size` prints the same counts, with no "New dependencies".
5. **A `git mv` inside `pkg/`:** sense and the gate excuse the old line and name a new one on line 3 (objection 5).
6. **The loop** will not start while `other/b.js`, outside `pkg/`, is staged.

Cycle 4's colliding-move test in `tests/hooks.test.js` still passes, now through `--relative` instead of the guard.

## Verification

- **On HEAD's sources** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\oldcode5.js`), before test 4 was extended:
  - Tests 1, 2, 3 and 5 fail.
  - Tests 4 and 6 pass there by design: on HEAD, paths and `git show` were both relative to the top of the repository, so they agreed. These two tests guard against fixing one site without the other, and the mutation run proves that they do.
- **Mutation checks** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate5.js` and `mutate5b.js`). Each of the 13 sites was undone in turn: the status strip, the loop's `whole`, and every `--relative` and `./`.
  - The first run caught 10 and missed 3: `addedByKind`, `notes.js` and `bin/potato` size.
  - Test 4 was then extended with the summary, the assertion note, `potato size` and the added rule. All 13 are now caught.
  - The sources were restored, and `git diff --stat` shows the 9 intended files.
- **Both reproductions:**
  - Under `pkg/`, the Stop gate shows `✗ potato rules`.
  - `potato check` and the CI runner exit 1.
  - Loosening the config is blocked, the same as at the top.
- **`npm run lint`:** clean.
- **`npm test`:** 149 tests, 148 pass, 0 fail, 1 skipped (the existing skip).

## Not done

- **Not tested:** git worktrees and submodules, git older than 2.56, case-sensitive filesystems, and timing on a large repository.
- **Cost:** `rev-parse --show-prefix` runs once per hook process and root (`prefix()` caches it), so a setup at the top pays one extra git call per hook run, not one per `status()` call.
- **`notes.js:33` under `diff.mnemonicPrefix`.** It does not pass explicit `--src-prefix`/`--dst-prefix`, so a user with that setting gets `w/` headers. This is a separate defect.
- **A rename that crosses the subdirectory boundary** reads as an add or a delete. This fails closed, and it is in the CHANGELOG.
