# Research: a moved file counts as all new lines, so moving a large file makes the gate demand a review

## The problem

The Stop gate measures how big the session's change is for two purposes:

- **The review prompt.** Once a change reaches `review.suggestAtLines` (default 400), the gate blocks once with "this is a large change (N lines) … launch the potato:reviewer subagent". The agent must run a reviewer before it can finish.
- **The size line the human reads on every stop:** "+N source, +M test lines in K files".

Both count a moved file as if every line were new, whether it was moved with `git mv` or a plain `mv`. A refactor that moves one 450-line file and changes one line in it is:
- reported as a 450-line change;
- blocked until a reviewer subagent has read 450 lines nobody wrote.

That costs a subagent run in tokens and minutes, and the size line misstates the work to the human. Cycles 4, 7 and 8 taught the rules scan, the per-edit hook, the test-deletion check and the assertion note to treat a move as a move. These two counts still do not. Cycle 8's audit lists the size line as left.

## Evidence

- **`hooks/potato-gate.js:334`:** `git.changedLineCount(root, baseline.head, mine.map((c) => c.path))` passes only the new paths, so `from` is dropped.
- **`hooks/lib/git.js` `changedLineCount`:** `git diff --numstat <base> -- <paths>`, with no `-M` and only the new path. A moved, tracked file therefore counts as all added. An untracked file (a plain `mv`) is counted by reading the whole file.
- **`hooks/lib/git.js` `addedByKind`:** `diff --numstat --no-renames`, plus whole untracked files. It feeds the size line (`potato-gate.js:388`) and `potato size` (`bin/potato:362`).
- **Reproduction** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c9-bigmove.js`). A 450-line `src/big.js` has one line changed, with the default config:

  | How the file changed | What the gate does |
  |---|---|
  | edited in place | `potato ✓ unit · +1 source, +0 test lines in 1 file` |
  | `git mv` to `lib/big.js` | `{"decision":"block","reason":"potato: the gate is green, and this is a large change (450 lines). … launch the potato:reviewer subagent …"}` |
  | plain `mv` to `lib/big.js` | the same block, with 451 lines |

## The change

Make both counts measure a moved file against its old path. `mine` already carries `from` for both kinds of move, after cycle 7.

1. **`hooks/lib/git.js`:** `changedLineCount` and `addedByKind` take an optional map from each new path to its old path.
   - For a moved path they do not use the per-path numstat or the whole untracked file. Instead they compare its base text (cycle 8's `showAll`, one `cat-file --batch` call for all moves) with its current text, line by line, as a multiset.
     - Added lines are those of the new file with no counterpart in the old one.
     - Removed lines are the old file's lines with no counterpart in the new one.
     - `changedLineCount` counts added plus removed, as numstat does.
     - `addedByKind` counts added lines, keeping its current rules on which lines count.
   - Unpaired paths go through exactly the code they go through today.
2. **The gate** passes `Object.fromEntries(mine.filter((c) => c.from).map(...))` to both calls.
   - The deleted old path is already in `mine` as part of the `R` row, so it is not counted twice. The build must confirm this.
3. **`bin/potato` `cmdSize`** passes the same map from its `changedSince` rows. That pairs `git mv`; a plain `mv` stays unpaired, as `potato check` already does, which is listed as left.
4. **Release 0.6.10**, with a CHANGELOG entry.

**Not in scope:** the review threshold's value, and making `potato check` or `potato size` pair a plain `mv`.

## Verification

- **End-to-end gate tests** (`tests/gate-extras.test.js` or `tests/moves.test.js`) on a 450-line file with one line changed:
  - After `git mv` there is no review prompt, and the size line says `+1 source`. This fails today.
  - After a plain `mv`, the same. This fails today.
  - A moved file that is also heavily rewritten still reaches the threshold, so the prompt still fires for real work.
  - A 450-line new file (no move) still gets the prompt.
- **`potato size`** after `git mv` reports the one changed line.
- **Mutation:** drop the moves map in the gate, count matched lines as added, and count only added lines in `changedLineCount`. A test must fail each time.
- `npm run lint` and `npm test`.
