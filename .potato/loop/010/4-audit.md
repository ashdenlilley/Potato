# Audit: the "assertions changed" note survives many edited tests, long paths and quoted names

The `potato:reviewer` read `git diff 92630c41cb74` plus the untracked files. It confirmed that the build fixed what it set out to fix: the Windows command-line overflow, the 200-file cap, and garbled quoted names. But sending tests edited in place through the moved-file comparison lost cases the old `git diff` caught, and no test noticed.

Its probe, `C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\rev10\probe.js`, compared old and new code on these cases:

| Test file edited in place | Old code | Build |
|---|---|---|
| Emptied to 0 bytes | flagged | **silent** |
| Over 2 MB, one assertion removed | flagged | **silent** |
| Assertion moved from test `a` to test `b` in the same file | flagged | **silent** |

## Findings and what was done

1. **Blocker: a test file emptied entirely was no longer reported.**
   - `rules.readText` returns `''` for an empty file, and the comparison's `.filter((m) => m.after)` dropped it as "unreadable".
   - Nothing else catches it, because "tests deleted" only sees deleted or moved-away files.
2. **Blocker: an edited test over 2 MB that lost an assertion was no longer reported.** `readText` returns `''` above 2 MB, and the old diff had no size limit.
3. **Should-fix: an assertion moved to another test in the same file now passed as harmless.** The multiset comparison does not know which test a line belongs to.

**Fixed, all three, by one change of approach.** Tests edited in place go back to git's own diff, which caught all three cases. The diff is built so the original defect cannot return:
- `changedExpectations` sends the paths in batches of up to 24,000 characters, each of which fits on a Windows command line. There is no cap.
- Each `+++` header is decoded with `rules.unquote`, now exported from `hooks/lib/rules.js`. It already decoded headers for `addedLines`, so a name git quotes or ends with a tab is the file's own.
- Only headers for the files asked about are counted, and the call runs under `--literal-pathspecs`. A name such as `tests/[e]dit.test.js` matches nothing else.
- Moved tests keep the cycle 8 comparison through `git.showAll`, now without its 200 cap.
- The CHANGELOG no longer says reordered assertions go unreported, because they are reported again, as before.

**Test.** The cycle's test in `tests/gate-extras.test.js` now also covers, through the gate:
- an emptied test;
- a test over 2 MB with an assertion removed;
- two assertions reordered;
- `tests/[e]dit.test.js` with an unrelated edit, which must not be named.

Together with the 201 long-path files, `tést` and `a b`, the note must read exactly `tests/a b.test.js, tests/edit.test.js, tests/empty.test.js, tests/huge.test.js, tests/order.test.js and 1 more`. An in-process call checks that the sixth is `tests/tést.test.js` and that `[e]dit` is not one.

**Nits, left as they are:**
- `showAll`'s 64 MB buffer could still drop the note for moved tests whose old versions total more than that.
- A tracked test whose name contains a newline is skipped for moves.

## Verification

- **Old code** (`HEAD:hooks/lib/notes.js`): the test fails with an empty note.
- **The build version** (the multiset for edited tests): the test fails, naming only `a b`, `edit` and `tést`.
- **Mutation** (`C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate10b.js`): all 5 caught, and the source was restored. The defects put back were:
  - one call with no batching;
  - headers not unquoted;
  - no want-set filter and no `--literal-pathspecs`, together, because each one alone covers the other;
  - the 200 cap restored;
  - batches stopping after the first.
- **`npm run lint`:** clean.
- **`tests/gate-extras.test.js`, `tests/subdir.test.js`, `tests/moves.test.js` and `tests/regressions.test.js`:** 54 tests, 53 pass, 1 skipped (the existing skip).
- **The full suite** is left to the gate.

## Left for the next cycle

- **The batching only bites on Windows.** CI runs on Linux and macOS, where the 201-file case guards only the cap.
- **A moved test emptied, or over 2 MB, says nothing either way.** This is cycle 8's choice. An emptied file is unlikely to be paired by git as a move, and reads as "tests deleted".
- **`showAll` and `git.git` read a failed call as empty output.** A git failure of any kind, not just ENAMETOOLONG, still silences a note rather than saying the check did not run. AGENTS.md asks hooks to fail visibly. This deserves its own cycle across `hooks/lib/git.js`.
- **Still open from earlier cycles:**
  - a plain `mv` in `potato size` and `potato check`;
  - moves past `diff.renameLimit`;
  - the temporary index can leak when a hook is killed;
  - the per-edit hook compares paths case-sensitively on Windows;
  - an invalid `POTATO_MODE` falls back without a word;
  - the sense hook ignores `scan.error`;
  - the `potato check` count line.
