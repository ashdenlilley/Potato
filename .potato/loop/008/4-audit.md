# Audit: the moved-test note, with tests that check the gate ran and one git call for all old versions

The `potato:reviewer` read `git diff d7c0ad77640c` plus the untracked files. It found no blockers, two should-fix findings and two nits. I fixed both should-fix findings and both nits: the first nit through the change for the second finding, the second by rewording the CHANGELOG.

## Findings and what was done

1. **Should-fix: the no-note cases passed even if the gate crashed or never paired the move.**
   - `say()` reads only `systemMessage`, and those cases checked only that the note was absent.
   - The reviewer made `movedExpectations` throw on unreadable text. The gate then printed "potato-gate crashed … Its checks did not run", and the test stayed green.
   - **Fixed:** in `tests/gate-extras.test.js`, a `quiet(out, why)` helper requires `^potato ✓ unit`, which means the gate ran and is green. It also requires that the output contain none of "assertions changed", "tests deleted" or "crashed". An unpaired move would show "tests deleted".
   - All five no-note cases use it. Their fixtures now configure a passing `unit` check, so there is a green line to match.
   - **Checked:** the reviewer's crash mutation is now caught.
2. **Should-fix: one `git show` per moved test.**
   - Moving a directory of 200 tests took `collect` about 13 s, on top of the suppression scan's own `git show` per file.
   - **Fixed:**
     - New `git.showAll(root, rev, paths)` reads every base version in one `git cat-file --batch` call. It names paths from the top of the repository (`prefix`) and reads the byte-sized output as a Buffer.
     - A path that is missing, is not a blob, or holds a newline gets no entry.
     - `movedExpectations` reads the current files first, then fetches the base versions only for those that read as text. That also settles nit 3.
   - **Test:** a whole `tests/` directory is moved to `spec/` with both files weakened. The note names both files, and `GIT_TRACE` shows exactly one `cat-file --batch` call.
3. **Nit: the base version had no size cap.** It is now fetched only for files whose current text is readable, so an unreadable file costs nothing. The batch call is bounded by the same 64 MB buffer as every other git call; if that overflows, no entry is returned, which means no note.
4. **Nit: an editor that adds a byte-order mark changes the first line, so the note fires.** This matches the check for edits in place. The CHANGELOG now says so, instead of suggesting all encoding noise is ignored.

## Verification

- **Mutation** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate8.js`): 8 of 8 caught. The sources were restored after each run (`git diff --stat hooks` showed only `git.js` and `notes.js`). The defects put back were:
  - no `R` rows;
  - a set instead of a multiset;
  - CR not ignored in the base version;
  - CR not ignored in the current file;
  - no skip for empty text;
  - a crash on empty text (the reviewer's case);
  - one `showAll` call per file;
  - `showAll` ignoring the subdirectory prefix.
- **`npm run lint`:** clean.
- **`npm test`:** 162 tests, 161 pass, 0 fail, 1 skipped (the existing skip).
- **The reviewer independently confirmed:**
  - no crash path;
  - textconv is not applied;
  - `eol`/`autocrlf`, UTF-16, git-crypt and LFS pointer files are handled safely;
  - Latin-1 files give no false note;
  - moved files are judged like edits in place for re-indented or commented-out assertions and for `test.skip`;
  - the note is deduplicated across stops through the same `state.noted`;
  - the subdirectory paths are right.

## Gate failure after the audit: a timing test that measured load

- **What failed:** the Stop gate went red on `tests/gate-extras.test.js` "rule gaps", with "took 6089 ms" against a 6,000 ms limit.
- **Not a regression from this cycle:**
  - The test takes about 3.3 s alone, both on the cycle 7 hooks (`git stash push -- hooks`) and on the current ones.
  - The timed section included a full Stop gate run, meaning node and git process start-up. Under the full suite, where test files run in parallel, that crossed the limit.
- **What the bound was guarding:** two parsing bugs that review once found, one quadratic and one exponential. Measured in-process, the two computations take 3 ms (`notes.collect` on 150,000 blank lines) and 0 ms (`golangciGaps`).
- **Fixed:**
  - The bound now times only those two calls, in-process, at 1,000 ms. That is tighter than the old 6,000 ms, and no longer depends on start-up time.
  - The end-to-end gate run is kept, untimed, and still asserts the note.
  - Nothing is skipped or loosened in effect.
- **Checked:**
  - With the old quadratic `^\s*` regex put back into `TEST_DEF`, the test fails with "took 8581 ms".
  - With the current code it passes (3.3 s for the whole test).

## Left for the next cycle

- **Moved files in the size line:** a moved file still counts as all added (`addedByKind --no-renames`).
- **Reordered lines:** moving lines around within a moved test gets no note. Edits in place may get one.
- **Split tests:** a test split in two files, and git pairing the wrong one of two similar tests, are not covered. The reviewer named both as unchecked.
- **Test time:** the new test adds about 30 s to `npm test`, as each case builds a fixture repository.
- **Still open from cycle 7:**
  - the temporary index can leak when a hook is killed;
  - the per-edit hook compares paths case-sensitively on Windows;
  - `potato check` reads a plainly moved, uncommitted file as new.
- **Still open from earlier cycles:**
  - an invalid `POTATO_MODE` falls back without a word;
  - session state across upgrades;
  - C-quoted non-ASCII paths in `numstat`, `map` and `lintgaps`;
  - the sense hook ignores `scan.error`;
  - the `potato check` count line;
  - the plugin icon, which is for the human.
- **Not checked:** Linux and macOS; real git-crypt or LFS setups.
