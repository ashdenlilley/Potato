# Research: a file moved with plain `mv` is read as deleted plus new, so potato blocks the agent on lines it did not write

## The problem

Agents move files from the shell with `mv` (or `Move-Item`), not only with `git mv`. Until the next `git add`, git sees such a move as a tracked file deleted plus an untracked file created, and never pairs the two. Since cycle 1, every potato check that reads moves has paired only what git pairs: the CI runner, the Stop gate, and, since cycle 4, the per-edit hook.

A plain `mv` therefore gets the treatment that cycles 1 and 4 removed for `git mv`:

- **The Stop gate goes red** on every rule violation the moved file already had. The agent cannot finish without "fixing" lines it never wrote (widening the change) or `git add`-ing the file. The gate releases only after its attempts run out.
- **The per-edit hook blocks** every edit to the moved file the same way.
- **In strict mode, a test file moved this way is a deleted test.** "✗ weakened checks / tests deleted: tests/a.test.js / Restore them…" blocks a move nobody asked to undo.

Every earlier note names this as a known gap that "fails closed":
- `001/2-challenge.md` objection 2;
- the "Not done" and "left" lists of cycles 1, 4 and 5;
- the 0.6.2 and 0.6.5 CHANGELOG entries.

It fails closed, but loudly and wrongly. The agent is told to fix things that are not broken, which is the behaviour potato exists to prevent ("smallest complete change").

## Evidence

- **Reproduction 1** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\plainmv-repro.js`). A committed `src/old.js` holds `var legacy = 1;`, and `.potato/rules.json` has a `no-var` rule. After SessionStart, the file is moved with `fs.renameSync` to `lib/old.js` and a clean line is appended. Today:
  - sense: `{"decision":"block", … lib/old.js:1 [no-var] … var legacy = 1;}`
  - Stop: `potato gate: RED … ✗ potato rules / lib/old.js:1 [no-var]`
- **Reproduction 2** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\plainmv-probe.js`, part 1). In strict mode, `tests/a.test.js` is moved with plain `mv` to `spec/a.test.js`. Stop: `✗ weakened checks / tests deleted: tests/a.test.js`.
- **Where moves come from:** `hooks/lib/git.js` `changedSince` pairs only what `git diff --name-status -M <base>` pairs. Untracked files come from `status()` as plain `A` rows.
- **How a moved file's lines are read:** `hooks/lib/rules.js` `addedLines` returns the whole file for an untracked path (`ls-files --error-unmatch` fails), so `from` is never used.
- **The approach works.** The probe (part 2) copied `.git/index` to a temporary file, ran `git add --intent-to-add -- spec/a.test.js` against the copy (`GIT_INDEX_FILE`), then ran `git diff --name-status -z -M --relative <base>` with the same index. The result was `R100\0tests/a.test.js\0spec/a.test.js\0`, while the user's real `git status` still showed ` D tests/a.test.js` and `?? spec/a.test.js`.

## The change

Pair untracked files with deleted tracked files the way git would pair them after `git add`, using a throwaway copy of the index. The user's index is never written.

1. **`hooks/lib/git.js`: a helper**, for example `withMoves(root, fn)`. When the working tree has both untracked files and deleted tracked files, it:
   - copies the index to a temporary file;
   - marks the untracked paths (under the root, cache directories excluded) intent-to-add in the copy;
   - runs `fn` with `GIT_INDEX_FILE` set for git calls;
   - removes the copy.

   When there are no such pairs, it runs `fn` unchanged and costs nothing.
2. **`changedSince` under that helper** reports a plain move as `{ code: 'R', from }`. The gate's renames map, the test-deletion check (via `sessionChanges`) and `potato check` then see a move, not a deletion.
3. **`hooks/lib/rules.js` `addedLines`/`scanFiles` read a moved file against its old path under the same index.** The path is tracked there, so the existing `-M` code path applies unchanged. This needs a way to pass the index environment to `rules.js`'s `git()`, which is the vendored runner (built-ins only). An `opts.env`, or reading `process.env` set for the duration, is for the challenge to weigh.
4. **`hooks/potato-sense.js`** asks only when the first scan has hits, as cycle 4 does, and only when the edited path is untracked.
5. **Release 0.6.8.** The CHANGELOG entry closes the "plain `mv`" gap stated in 0.6.2 and 0.6.5.

**Not in scope:**
- **The CI runner (`main()`).** In CI every file is committed, so git already pairs moves there.
- **Moves rewritten below git's 50% similarity.** They read as new, as they do for `git mv`.

## Verification

- **End-to-end tests** with the real hooks: a plain `mv` (`fs.renameSync`) of a file holding an old violation, then a clean edit.
  - Sense is silent, and the Stop gate is green.
  - A new violation in the moved file is still named, on its own line only.
  - In strict mode, a test file moved with plain `mv` is not "tests deleted", while a test file actually deleted still is.
  - A new untracked file holding a violation (no deletion anywhere) still blocks. So does a new file when an unrelated file was deleted and the two are not similar.
  - The real index is unchanged after each hook: `git status --porcelain -uall` and `git diff --cached` match before and after.
- **Each test fails on today's code.**
- **Mutation:** disable the helper, drop the intent-to-add, and drop the environment passed to `rules.js`, in turn; a test must fail each time.
- `npm run lint` and `npm test`, which run under the hostile git config from cycle 6.
