# Challenge: with potato in a subdirectory, the rules and the config guard silently stop working

The potato:adversary subagent reproduced every silent pass in the note, and could not refute the diagnosis or the `--relative` approach.

It prototyped the change on a copy of HEAD: 14 lines added and 12 removed across 5 files. On that copy:

- `npm test` is 142 pass, 0 fail, 1 skipped, the same as HEAD.
- Both reproductions under `pkg/` go from silent to blocked, or to exit 1.

The plan survives with six changes.

## What the adversary confirmed

- **The defect is real.** Under `pkg/`:
  - The Stop gate shows only `✗ unit`.
  - `potato check` and the CI runner exit 0 "clean".
  - Loosening the config in strict mode gives no block.
- **The usual layout is unaffected.** At the top, `rev-parse --show-prefix` prints an empty line, and `--relative` output is the same as without it. Git also corrects the case of the prefix (`PKG/` gives `pkg/`).
- **Git behaves as the note assumes.** Tested on 2.56.1:
  - A rename inside `pkg` stays `R`; one crossing in reads as `A`, one crossing out as `D`.
  - `-U0 --relative` headers read `+++ b/src/a.js`, and `log --name-only --relative` prints relative paths.
  - `--relative` works together with `--literal-pathspecs` and a pathspec.
  - `show base:./src/a.js` works, while `show base:src/a.js` fails.
  - `status --porcelain=v1 -z` prints paths from the top even with `status.relativePaths`.
  - Explicit `--src-prefix`/`--dst-prefix` override `diff.noprefix` and `diff.mnemonicPrefix`.

## Objections

1. **Filtering `status()` breaks the loop's dirty-tree guard.** **Held.**
   - `hooks/lib/loop.js:107-109` refuses to start on a dirty tree, and the cycle commit (`loop.js:202`) commits the whole index.
   - With the filter, a change staged outside `pkg/` no longer stops `loop.start`, so the loop would commit it under its own name. The prototype showed this: HEAD refused with "(other/b.js)", and the patched copy started.
   - **Fix:** `status()` keeps its whole-repository meaning for the loop. A separate root-relative reading serves the gate, or the loop checks the unfiltered status.
2. **Three of the four `git show` fixes have no test, and one fails open.** **Held.** The adversary reverted each `./` on the patched copy:
   - **`potato-gate.js:54`:** a strict session that removes a rule from `pkg/.potato/rules.json` goes from blocked to missed. `rulesOnlyAdded` returns true when `show` fails, so this site fails open.
   - **`potato-gate.js:146`:** a version bump in `pkg/package.json` becomes a false "new dependencies" block.
   - **`rules.js:272`:** an existing `eslint-disable` becomes a false "no-new-suppression".
   
   **Fix:** add a subdirectory test for each.
3. **`--relative` on `changedLineCount` does nothing.** **Held.** It reads only the counts, and the pathspec is already relative to cwd (`hooks/lib/git.js:117-119`). Drop that site.
4. **Commits made during the session have no test.** **Held.** Reverting `--relative` on `committedSince` lets a violation committed during the session through. Add that test.
5. **The gate half of the `git mv` test passes on today's code.** **Held.** Today the gate is silent on everything under `pkg/`, so "the old line is excused" passes already. The test must also check that a new line in the moved file is named. The sense half does fail on HEAD. Cycle 4's colliding-move test still passes after its guard is removed.
6. **A Stop test whose edit goes through sense does not catch a missing status strip.** **Held.** Sense records the edited file, and `sessionChanges` accepts touched files, so `✗ potato rules` still showed with the strip removed. Keep at least one Stop test where nothing goes through sense: the config-loosening test, or the rule-removal test.
7. **A file moved out of `pkg/` now reads as deleted.** **Held, as a CHANGELOG line.** A test file moved out of `pkg/` and committed now gives a strict-mode "tests deleted" block. This fails closed, and the CHANGELOG says so.
8. **The list of path sources.** **Held, as corrections.**
   - It missed `loop.js:108` (objection 1).
   - The whole-repository `git diff HEAD` in `git.js:176` and `baseline.js:34` stays as it is. Edits outside `pkg/` still mark the tree dirty and re-run the gate, which is harmless.
   - The protected entries are the explicit paths in `runtime.js:65-67`, not `.potato/**`.
   - The `+++ b/${rel}` comparison is at `rules.js:258`.
   - `notes.js:33` breaks under `diff.mnemonicPrefix`. That is a separate defect, left for later.
9. **The layout is unusual.** **Does not refute it.**
   - `potato init` cannot create it: it walks up to the repository top. The init skill points sub-packages to `cwd`, and the README says detection covers the root "and one directory down".
   - So users reach it by hand, or by importing a package that already had its `.potato/` committed.
   - Refusing or warning in every entry point would leave such users with a red build and no way to green. Making the root the git top would stop the hooks from reading `pkg/.potato`.
   - The fix changes nothing at the top and fits one cycle.

## The plan that survives

1. **`hooks/lib/git.js`:**
   - Add `--relative` to `changedSince`, `renamedFrom` and `committedSince`, and to the `addedByKind` diff.
   - Make the root-relative view of `status()` the default for the gate and fingerprints. Add a parameter, or a separate function, that the loop's dirty-tree guard uses for the whole repository.
   - Remove cycle 4's prefix guard in `renamedFrom`.
2. **`hooks/lib/rules.js`:** `addedLines` and `main()` get `--relative`, and `newSuppressions` shows `${base}:./${path}`.
3. **`git show`** in `hooks/potato-gate.js:54` and `:146`, and in `bin/potato:367`, uses `:./`. `notes.js:32` gets `--relative`.
4. **Tests, all with `.potato` under `pkg/` and each failing on today's code:**
   - **Stop gate:** it names the rule hit.
   - **CLI and CI runner:** `potato check` exits 1, and the CI runner exits 1 with `--base`.
   - **Strict session:**
     - loosening the config is blocked;
     - removing a rule is blocked, with no edit going through sense;
     - a dependency version bump is not called a new dependency;
     - an existing suppression is not new.
   - **A commit during the session:** a violation committed then is named.
   - **`git mv` inside `pkg/`:** sense and the gate excuse the old line and name a new one.
   - **The loop:** `loop.start` still refuses when there is staged work outside `pkg/`.
5. **Release 0.6.6:**
   - The CHANGELOG entry says to re-run `potato init` to refresh the runner.
   - It says renames that cross the subdirectory read as an add or a delete.
   - It closes the 0.6.5 exclusion.

**Verification:**
- Remove `--relative`, the `./` and the status strip, one site at a time; a test must fail each time.
- `npm run lint` and `npm test`.

**Not checked by the challenge:**
- git worktrees and submodules;
- git older than 2.56;
- case-sensitive filesystems;
- timing on a large repository.
