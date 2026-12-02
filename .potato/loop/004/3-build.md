# Build: the per-edit check keeps a moved file's old lines old

## What changed

- **`hooks/lib/git.js`: added `renamedFrom(root, base, rel)`.**
  - It returns the path `rel` had at `base` when git pairs it as a rename, or `null`.
  - It returns `null` at once when there is no base, for example in a repository with no commits.
  - Otherwise it makes one `git diff --name-status -z -M --diff-filter=R <base>` call and reads the `R<score>\0old\0new\0` triples. The call compares the working tree with `base`, so it pairs a committed move, a staged `git mv`, and either one followed by an edit.
- **`hooks/potato-sense.js`.** When the first scan has hits, it asks `renamedFrom`. If the file was moved, it rescans with `renames: { [rel]: from }`, as the Stop gate does (`hooks/potato-gate.js:114-118`). A clean edit makes no extra git call.
- **A deviation from the challenge's plan:**
  - The plan skipped the lookup for untracked files. I did not add that skip, because finding out whether a path is tracked costs a git call of its own (about 60 ms). It would only save the 126 ms lookup on an edit that already blocks.
  - An untracked path is never paired as a rename, so the lookup returns `null` and the result is unchanged. The test covers this.
- **Release 0.6.5.**
  - `package.json` and `.claude-plugin/plugin.json` are bumped.
  - The `CHANGELOG.md` entry says the after-edit gap stated in 0.6.2 is closed for `git mv`, and names what is still read as all new: a plain `mv`, and a move rewritten below git's similarity threshold.

## Tests

`tests/hooks.test.js`, one end-to-end test. It runs the real `potato-sense.js` with real stdin, and the real Stop gate:

1. **New files stay all new.** A new file holding `var legacy = 1;` is blocked on `:1 [no-var]`, both untracked and after `git add`. This also shows that the rule's regex fires on that exact line.
2. **A moved file's old lines are excused.** After `git mv src/old.js lib/old.js` and a clean appended line, the sense hook returns nothing, and the Stop gate output has no `no-var`.
3. **A new violation in the moved file is still caught.** A new `var` on line 4 blocks, names `lib/old.js:4`, and does not name line 1.

## Verification

- **Mutation checks** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate4.js`). Each part was put back in turn and the test run; all 4 were caught:
  - The lookup is turned off. This is today's behaviour, so the test fails on today's code.
  - `-M` is replaced by `--no-renames`.
  - The old and new paths are swapped in the parser.
  - New files are excused whenever no rename is found.

  The sources were restored, and `git diff --stat` showed only the intended changes.
- **The reproduction** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\sense-move-repro.js`): the sense hook now prints `null`, where it used to print a block. The Stop gate is unchanged: `potato ✓ unit`.
- **`npm run lint`:** clean.
- **`npm test`:** 142 tests, 141 pass, 0 fail, 1 skipped (the existing skip).

## Not done

- **A plain `mv` (untracked new path)** is still read as all new, in the gate too.
- **A move rewritten below 50% similarity** is still read as all new, in the gate too.
- **The gate's "+N source lines" summary** still counts a moved file as all new (`hooks/lib/git.js` `changedLineCount`, `--no-renames`). It is cosmetic.
- **Not timed on a large repository.** By construction, clean edits pay nothing, and only blocked edits pay one extra `diff -M`.
- **The sense hook ignores `scan.error`.** That is still open; the Stop gate reports it once per session.
