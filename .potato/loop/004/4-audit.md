# Audit: the per-edit check keeps a moved file's old lines old

The `potato:reviewer` read `git diff 0db4f1f9ed69` plus the untracked notes. It reported no blockers, two should-fix findings and three nits. I fixed both should-fix findings, because the first was a regression.

## Findings and what was done

1. **Should-fix, a regression: with `.potato` in a subdirectory, the rescan could hide a new violation.**
   - `rel` is relative to potato's root. In a monorepo that root can be `pkg/`. `git diff --name-status` names paths from the top of the repository. When an unrelated top-level move (`lib/x.js` → `lib/a.js`) had the same text as the edited `pkg/lib/a.js` relative to `pkg/`, `renamedFrom` returned `lib/x.js`. `addedLines` then never found its `b/lib/a.js` header and returned no lines. So a new `var` that the hook blocked before this change went silent.
   - **Fixed.** `renamedFrom` returns `null` when `git rev-parse --show-prefix` is not empty. In that layout, sense behaves exactly as before this cycle: a moved file still reads as all new, which fails closed. The extra call runs only on an edit that already has a hit.
   - **Test:** a new end-to-end test reproduces the collision and asserts the block on `lib/a.js:2`.
2. **Should-fix: the test covered a tree with only one change.** Three mutations went uncaught: a stride of 2, no `--diff-filter=R`, and `if (true)` in place of the hits guard. That last one leaves "a clean edit costs nothing extra" untested.
   - **Fixed.** The test now runs with another `git mv` (`src/two.js` → `b/two.js`) and a modified file (`a/m.js`), both sorting ahead of the edited file.
   - A clean edit runs under `GIT_TRACE`, and the test asserts that git received no `--diff-filter=R` call.
3. **Nit: "the gate agrees" also passed when the gate printed nothing.**
   - **Fixed.** The fixture pins a passing `unit` check, and the test asserts that the gate's message names it before checking for `no-var`.
4. **Nit: case.** A moved file edited through a path in a different case from git's still blocks as all new. That is the same as a plain edit typed that way today. Left as is.
5. **Nit: untracked files.** An untracked new file with a hit pays one whole-tree diff, and the result is still correct; 3-build.md explains why. Left as is.

The CHANGELOG 0.6.5 entry now also names the subdirectory layout as still read as all new.

## Verification

- **Mutation checks** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate4b.js`), run against both sense tests. All 7 were caught:
  - the lookup turned off (today's code);
  - the lookup always on;
  - no `--diff-filter=R`;
  - a stride of 2;
  - the prefix guard removed;
  - old and new paths swapped;
  - `--no-renames`.

  The sources were restored, and `git diff --stat` shows only the intended files.
- **`npm run lint`:** clean.
- **`npm test`:** 143 tests, 142 pass, 0 fail, 1 skipped (the existing skip).
- The reviewer also confirmed these through the real hook:
  - a path renamed twice;
  - an edit from a subdirectory `cwd`;
  - copies;
  - a copy whose source is then removed;
  - a new file at the old path;
  - a non-ASCII path with a space;
  - a null or bogus base.

## Left for the next cycle

- **With `.potato` in a subdirectory, the Stop gate misses a plain new violation.** The reviewer found this in the same layout, in code this cycle did not touch:
  - `git.changedSince` returns paths from the top of the repository, and `scanFiles` reads them as relative to potato's root.
  - So sense blocks a new `var`, but the gate is silent on it. Moves are also not paired by sense or the gate there.
  - This is the most serious open item: a check silently does not run.
- **Still read as all new, in the gate too:** a plain `mv` (untracked new path), and a move rewritten below git's similarity threshold.
- **The gate's "+N source lines" summary** counts a moved file as all new (`changedLineCount`, `--no-renames`).
- **The sense hook ignores `scan.error`.** The Stop gate reports it once per session.
- **Still open from cycle 3:**
  - a guard parse check on edits to `.potato/config.json` and `rules.json`;
  - an invalid `POTATO_MODE` falling back silently;
  - `potato check` dropping its count line when there is also a rules error.
- **Not checked:** timing on a large repository, case-sensitive filesystems, and `claude plugin validate .` and `claude plugin test .`.
