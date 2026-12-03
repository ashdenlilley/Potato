# Audit: a moved file is compared with where it came from

The potato:reviewer subagent reviewed `git diff 0e9df027d370` and the loop notes. It reported no blockers and three issues that should be fixed. I fixed all three, and its third finding exposed a fourth problem.

## Findings and what was done

1. **The paths given to git were read as patterns, and the parser did not check which file a diff belonged to.** This should be fixed, and it is a regression against the old runner. The reviewer showed it with `git mv 'pages/[id].js' 'app/[id]/page.js'` plus a new `pages/i.js`: the pattern `[id]` matched `pages/i.js`, so its lines were reported as lines of the moved file. With a rule limited to `app/**`, the old runner was clean and the new one failed. The `mine` flag was dead code: removing it left every test passing.
   **Fixed:**
   - `addedLines` runs git with `--literal-pathspecs`, for `ls-files` too.
   - It forces the `a/` and `b/` prefixes.
   - For a moved file, it counts a diff only when the diff's new-side name, unquoted, is `b/<rel>`. The new `unquote()` handles git's C-style quoting and octal bytes, and drops the tab git adds after a name that contains a space. That tab also follows a quoted name, which the first version missed. The new test caught it: lines were dropped, so a violation would have slipped through.
   - For a file that was not moved, the diff holds a single file, so the name is not compared. On Windows, an edited file's path can differ in case from git's spelling of it.
   - The old single-file path also had the pattern problem, because every changed file whose name contains `[`, `*` or `?` was passed as a pattern. The changelog says this is fixed too.

   **Tests:**
   - `pages/[id].js` moved and `pages/i.js` added: no lines.
   - `tool` moved to `tool.js` and `tool/x.js` added: no lines. With the name check replaced by the old `/dev/null` test, this fails.
   - `lib/ö old.js` moved to `lib/ö new.js` with one line added: exactly that line, as `{ n: 9 }`.
2. **No test pinned `-M`.** git follows renames by default, so removing the flag changed nothing in the tests. **Fixed:** the CI-runner test now runs with `diff.renames=false` set through `GIT_CONFIG_COUNT`.
3. **No end-to-end test of `potato check --base` after a move.** **Fixed:** a new test runs the real CLI after a committed `git mv` of a file with an old rule violation and expects exit 0.

The reviewer also checked these and found them fine:
- paths with spaces and non-ASCII names in `main()`;
- content lines that start with `++`;
- a deletion at the top of a moved file;
- binary moves;
- the `-z` name-status parsing;
- `-M` overriding `diff.renames=copies`;
- a new file committed at a moved file's old path, which is scanned as all new, as before.

## Verification after the fixes

- `node --test tests/rules.test.js`: 11 pass. With the old `hooks/lib/rules.js` (`git stash`): 4 fail and 7 pass.
- With the name check removed by hand: the literal-paths test fails. Restored afterwards.
- `npm run lint`: clean.
- `npm test`: 131 tests, 130 pass, 0 fail, 1 skipped (the existing skip).
- The scratch reproduction from research: `node hooks/lib/rules.js --base main` exits 0.

## Left for a later cycle

- `hooks/potato-sense.js:31` (per-edit checks) still calls `scanFiles` without renames, so after a `git mv`, editing the moved file is blocked on its old custom-rule lines while the Stop gate passes. The fix needs a rename-detecting status on each edit. The changelog states it.
- A file moved with plain `mv` and not yet added to git is still read as all new in the gate, because `addedLines` takes the whole of an untracked file.
- Not checked:
  - `potato prose`, `claude plugin validate .` and `claude plugin test .`;
  - git's rename limit in a large repository (it falls back to read-as-new, the old behaviour);
  - a vendored `.potato/check.js` in a real CI checkout.
