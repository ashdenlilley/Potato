# Challenge: the per-edit check blocks the agent on old lines of a moved file

The potato:adversary subagent reproduced the defect and could not refute it. It prototyped the fix outside the repository, and the fix works. The plan survives, with a cheaper lookup and a stronger test.

## Objections

1. **Is the defect real?** Not refuted.
   - The reproduction prints the block from `hooks/potato-sense.js` on `lib/old.js:1 [no-var]`, while the Stop gate is green on the same tree. The note's citations are accurate (`hooks/potato-sense.js:31`, `hooks/potato-gate.js:114-118`, `hooks/lib/rules.js:306-307`).
   - A `git mv` followed by an import fix is a routine refactor. In gate and strict mode it gets a false block.
2. **Is it worth a cycle?** Not refuted.
   - Three audits list it as left over, and `CHANGELOG.md:43` states it as a known gap.
   - It is the one open gap that blocks correct work. The others (`scan.error` in sense, a parse check on config edits, an invalid `POTATO_MODE`) stay silent; they don't block anything wrongly.
3. **Does the fix hold?** Correctness holds. The prototype excused the old line in these cases, while a new `var` on line 4 of a moved file is still named:
   - a staged `git mv` with a working-tree edit;
   - a move committed mid-session;
   - a path with spaces;
   - a path with brackets (`pages/[id].js` → `app/[id]/page.js`);
   - a case-only rename.

   `rel` always uses `/` (`hooks/lib/runtime.js:401-403`), and `-z` turns off path quoting.

   Two edge cases:
   - **Null base** (a repo with no commits): the helper must return early. **Held.**
   - **A move rewritten below git's 50% similarity:** git reports it as an add plus a delete, so it still blocks. The gate uses the same rename detection and agrees. **Accepted as a stated limit.**
4. **The cost control in the note makes things worse.** **Held; it changes the plan.** The adversary measured on this 360-file repository, on Windows:

   | Call | Time |
   |---|---|
   | `cat-file -e` | ~61 ms |
   | `changedSince` | ~280 ms |
   | sense hook on an existing file | ~280 ms |
   | sense hook on an untracked new file | ~207 ms |

   - Step 1 adds about 60 ms to every edit, including clean ones.
   - A new file created with Write is untracked. `cat-file` fails on it, so step 2 runs the full lookup on every edit to it, about 550 ms in all. That lookup can never help, because an untracked path is never paired as a rename, and `addedLines` already takes the whole file (`hooks/lib/rules.js:227-228`).
   - **Fix:** look up a rename only when the first scan has hits. Clean edits then pay nothing. In that branch, skip a null base and an untracked file. Then run one `git diff --name-status -z -M --diff-filter=R <base>` (about 126 ms) and rescan with `renames`. This skips the second `validBase` and the `status -uall` that `changedSince` makes.
   - `sessionChanges` costs more, and session state holds no renames. Putting the lookup inside `scanFiles` would repeat work the gate and the CI runner already do.
5. **The test plan cites a sense test that does not exist.** **Held.**
   - No sense test covers a new file holding a violation. The only sense rule test edits an existing file (`tests/hooks.test.js:73-86`).
   - A lookup that wrongly excused new files would pass the whole suite. Add a new file with a violation, both untracked and after `git add`; each must still block.
   - The tests use `git mv`, not `fs.renameSync`.
   - Each test first asserts that the rule fires. A rule regex that lost its backslashes once made a run pass for the wrong reason.
6. **Release work is missing.** **Held.** Bump `package.json` and `.claude-plugin/plugin.json` to 0.6.5, and add a `CHANGELOG.md` entry. A test holds this. The entry says the gap stated at `CHANGELOG.md:43` is closed for `git mv`, with plain `mv` still open.
7. **`newSuppressions`** is irrelevant here: sense does not pass `suppressions`. Not an objection.

## The plan that survives

1. **`hooks/lib/git.js`: add `renamedFrom(root, base, rel)`.**
   - It returns the path `rel` had at `base`, or `null`.
   - It returns `null` at once when there is no base.
   - Otherwise it makes one `diff --name-status -z -M --diff-filter=R <base>` call and parses `R<score>\0old\0new\0` the way `changedSince` does.
2. **`hooks/potato-sense.js`.** When the first `scanFiles` has hits, and `rel` is tracked and has a `from`, rescan with `renames: { [rel]: from }` and use that result. An untracked path skips the lookup.
3. **Tests (end to end, the real hook with real stdin):**
   - A `git mv`'d file holding an old violation, then a clean edit: no block.
   - A new `var` added to the moved file: blocked, naming only the new line.
   - A new file holding a violation, untracked and then staged: still blocked.
   - Each test asserts the rule fires on a positive case first.
4. **Release 0.6.5.** Bump both version files and add the CHANGELOG entry.

**Verification:**
- The tests fail on today's code (stash the source).
- Each part is put back by mutation, and its test must catch it.
- The reproduction script shows sense and the gate agree.
- `npm run lint` and `npm test`.

**Not checked by the challenge:**
- timing on a large repository;
- Linux and macOS case sensitivity;
- non-ASCII paths.
