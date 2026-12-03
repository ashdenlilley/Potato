# Audit: with potato in a subdirectory, the rules and the config guard work again

The `potato:reviewer` read `git diff 5d221a040176` plus the untracked files. It reported one blocker, two should-fix findings and two nits. It confirmed that each of the 13 fix sites is pinned by a test, and that behaviour at the top of a repository is unchanged. I fixed the blocker and the first should-fix finding. The second is small, and is left for a later cycle with its reason.

## Findings and what was done

1. **Blocker: under `pkg/`, a new untracked file outside `pkg/` no longer made the gate run its checks again.**
   - `fingerprint` hashed the whole-repository `git diff HEAD`, but walked the filtered `status(root)` for untracked files. A file created outside `pkg/` left the fingerprint unchanged, so the gate reused a green run on a tree whose check now failed.
   - At `5d221a0`, the second Stop was red. After the build, it was `null`.
   - The challenge note's claim that "edits outside pkg/ still mark the tree dirty" was true only for tracked files.
   - **Fixed.** `fingerprint` walks `status(root, { whole: true })` and stats each path from the top of the repository, which it gets from the cached prefix.
   - **Test:** "a change outside the root still makes the gate run again":
     - a green run;
     - a new `../shared/new.js` that fails the check, which turns red;
     - a fix, which turns green;
     - new content in the same untracked file, which turns red. Here only the file's stat changes.
2. **Should-fix: a test moved out of `pkg/` with a staged `git mv` was not seen until it was committed.**
   - Porcelain lists a staged rename under its new path, which is outside the root and was dropped. Without a status row, `sessionChanges` threw away the `D` that `changedSince` reports.
   - So in strict mode a staged move passed, while a committed one blocked. The CHANGELOG claimed both blocked. The same gap let a staged `git mv` of `.potato/config.json` out of the root through the config guard.
   - **Fixed.** `status()` emits a `D` row for the old path when a rename leaves the root.
   - **Test:** "a test moved out from under the root, staged or committed, is a deleted test there". It covers both cases in strict mode.
3. **Should-fix, left as is: a session resumed across the upgrade keeps `baseline.dirty` in the old, top-relative form.**
   - Edits made before the session then count as the session's work.
   - It affects only the subdirectory layout, one session, and fails closed (the gate checks more, not less).
   - The fix belongs higher up: a format version on session state. It is listed below.
4. **Nit, already known: `notes.js` breaks under `diff.mnemonicPrefix`.** It reports `w/tests/b.test.js`; adding `--dst-prefix=b/` fixes it. Listed below.
5. **Nit, pre-existing: non-ASCII paths come back quoted** from `addedByKind --numstat` and the `notes.js` headers, because neither reads with `-z`. Listed below.

The CHANGELOG 0.6.6 entry now also says that a change anywhere in the repository still makes the gate run its checks again.

## Verification

- **Mutation checks** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate5d.js`). Each audit fix was put back to its pre-audit form, and all 3 were caught:
  - `fingerprint` walking the filtered status;
  - stat taken from root instead of the top;
  - no `D` row for a staged move out.
  
  The first run missed the stat change. Creating a file already changes the status rows, so the test now also rewrites an already-untracked file. Its sources were restored.
- **The reviewer's own mutation run** covered the 13 build sites, and every one was caught.
- **`npm run lint`:** clean.
- **`npm test`:** 151 tests, 150 pass, 0 fail, 1 skipped (the existing skip).

## Left for the next cycle

- **Session state across upgrades.** A session resumed across 0.6.5 → 0.6.6 under a subdirectory setup compares old-form `baseline.dirty` with new-form paths. A format version on session state, or rebuilding the baseline when the format changes, would fix this class of problem.
- **`hooks/lib/notes.js:33` under `diff.mnemonicPrefix` or `diff.noprefix`.** It needs explicit `--src-prefix=a/ --dst-prefix=b/`, as `rules.js` passes. Today it reports `w/<path>`, and the subdirectory test "what the base already had" fails under that setting.
- **Non-ASCII paths** in `addedByKind`'s `--numstat` and the `notes.js` headers come back C-quoted under the default `core.quotepath`. Read them with `-z`, or unquote them as `rules.js` does.
- **The loop's dirty guard** refuses unstaged and untracked work outside the root, which its `git add -A -- .` would not take. It is conservative, and unchanged.
- **Still open from earlier cycles:**
  - a plain `mv` of an untracked file;
  - the sense hook ignoring `scan.error`;
  - a guard parse check on config and rules edits;
  - an invalid `POTATO_MODE` falling back silently;
  - `potato check` dropping its count line when there is a rules error.
- **Not checked:** git worktrees and submodules, git older than 2.56, symlinked or junctioned roots, case-sensitive filesystems, timing on a large monorepo, and `claude plugin validate .` / `claude plugin test .`.
