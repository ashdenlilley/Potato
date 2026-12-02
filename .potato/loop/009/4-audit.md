# Audit: moved files count their changed lines, and no count depends on the length of a command line

The `potato:reviewer` read `git diff 03fc49bf1c1d` plus the untracked files. It found no correctness bug in how a moved file is counted, and no blockers. It checked:
- the `-z` parsing;
- that only pairs `changedSince` also made are used;
- that a large file paired with a small unrelated one still counts its changed lines;
- no double counting, and copies;
- fingerprint and reuse;
- that each new assertion would fail on the old code.

It reported two should-fix findings. They have one cause, and I fixed both.

## Findings and what was done

1. **Should-fix: moving a directory of more than about 200 files still asked for a review on Windows.**
   - `moveStats` put every old and new path on the command line. At about 250 moves that passed Windows' 32,767-character limit: `spawnSync` failed with `ENAMETOOLONG`, the map came back empty, and every file counted as new again.
   - That is exactly the case the challenge named ("moving a directory of small files").
   - **Fixed:** `moveStats` now reads the whole-tree diff with no path list, the same diff `changedSince` makes. git therefore pairs exactly as it did there.
2. **Should-fix, existing before this cycle: a large real change could skip the review prompt on Windows.**
   - `changedLineCount` and `addedByKind` put up to 400 paths on the command line. For 450 staged new files under a long directory, the call failed, and tracked changes counted 0 lines. The review prompt failed open, and the size line said "+0".
   - This cycle had copied the same pattern into `moveStats`.
   - **Fixed:** a new `numstat(root, b, renames, env)` in `hooks/lib/git.js` runs one whole-tree `git diff --numstat -z (-M | --no-renames) --relative <base>`. It parses the rows, including rename rows, into `{ added, deleted, path, from }`. All three functions use it and keep only the paths they want.
     - No path list goes on any command line.
     - `-z` also fixes the open item "C-quoted non-ASCII paths in `numstat`" for these counts.
   - **Test:** `tests/moves.test.js`, "size: hundreds of long paths are counted…", in-process against `hooks/lib/git.js`. It uses 200 paths of about 200 characters, about 40,000 characters in all.
     - After a directory `git mv`, there are 200 move entries, 0 changed lines, and `{ src: 0, files: 200 }`.
     - The same number of new files, staged, gives 600 lines and `{ src: 600, files: 200 }`.
   - **Checked against the old code:** `git show 03fc49b:hooks/lib/git.js` on the same fixture gives `changedLineCount 0` and `addedByKind {"src":0,"files":0}` (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c9-argv.js`). The new code gives 600 and `{"src":600,"files":200}`.
   - The CHANGELOG entry names this fix.

## Verification

- **The reproduction** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c9-bigmove.js`) still gives `+1 source`, with no review prompt, for an edit in place, a `git mv` and a plain `mv`.
- **The build's 6 mutations** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate9.js`) are all still caught. The sources were restored after each run.
- **`npm run lint`:** clean.
- **`npm test`:** 164 tests, 163 pass, 0 fail, 1 skipped (the existing skip). This includes the subdirectory size-line tests, now under `--relative`.

## Left for the next cycle

- **Other unbounded path lists on a command line.** At least `notes.js` `changedExpectations` passes up to 200 paths, and `rules.js` and `potato check` may too. On Windows they could silently drop notes or hits the same way. Not audited here.
- **Plain `mv` in `potato size` and `potato check`:** a plain `mv` still reads as a new file there.
- **Large directory moves:** moves past `diff.renameLimit` are not paired by git and count in full.
- **Still open from earlier cycles:**
  - the temporary index can leak when a hook is killed;
  - the per-edit hook compares paths case-sensitively on Windows;
  - an invalid `POTATO_MODE` falls back without a word;
  - session state across upgrades;
  - the sense hook ignores `scan.error`;
  - the `potato check` count line;
  - the plugin icon, which is for the human.
- **Not checked:** Linux and macOS, where the command-line limits are far larger; and real filenames containing tabs or newlines, which Windows forbids.
