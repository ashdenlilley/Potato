# Challenge: count a moved file with git's own `numstat -M`, not a line multiset

The `potato:adversary` reran the reproduction and confirmed the defect:
- Edited in place, the one-line change gives `+1 source`.
- After `git mv`, the gate blocks with "large change (450 lines)".
- After a plain `mv`, it blocks with 451 lines.

No earlier cycle refuted this. Cycles 4 and 8 deferred the size line as cosmetic, and neither looked at the review prompt, which blocks. The adversary found nothing more valuable on the open lists. The plan survives, but its counting method does not.

## Objections

1. **Held in part: the cost was overstated.**
   - `reviewAsked` (`hooks/potato-gate.js:333,336`) allows one prompt per session, and the reviewer reads the diff. For a `git mv`, git's rename detection already makes that diff a one-line hunk.
   - The real cost is one needless blocking stop and one subagent run.
   - It fires more often than "one large file" suggests: moving a directory of small files reaches 400 lines as easily.
   - **The plan stands.** The research note's wording, "a reviewer reads 450 lines nobody wrote", is withdrawn.
2. **Held, and this decides the method: the multiset under-counts a rename plus a reorder, which is the unsafe direction for a review trigger.**
   - After `git mv`, reversing all 450 lines still pairs (`R100`). The multiset counts 0, while `git diff --numstat -M` counts `449 449`.
   - In place, the same edit counts 898 and prompts. So renaming a file would hide a rewrite from the prompt.
   - **Plan change:** count moved files with git's own `diff --numstat -z -M <base> -- <from…> <path…>`.
     - For a plain `mv`, this runs under cycle 7's temporary index, inside the gate's existing `withMoveIndex` callback.
     - The adversary checked that this gives `1 1` for both kinds of move.
3. **Held: the multiset would double-count on CRLF checkouts.** With `core.autocrlf=true` (set system-wide here), the raw multiset gave 900. `numstat` compares normalised content, so choosing it settles this.
4. **Held: binary and unreadable moved files were unspecified.**
   - With `numstat` a binary file is `-\t-`. It is counted as 0 lines, which is what a binary tracked file counts today. A plain-moved binary file was skipped before (NUL check), so it is not newly hidden.
   - Oversized text files are counted by git as usual.
5. **Held: "its current rules on which lines count" was ambiguous.**
   - Tracked files count every added line (numstat). Untracked files count non-blank lines.
   - **Plan change:** a moved file counts as numstat counts it, like any tracked change.
6. **Confirmed: no double counting.** `changedSince` gives only the `R` row for a move (`hooks/lib/git.js:87-88`). The worktree ` D` of a plain `mv` is not added (`:97`).
7. **Held: the proposed mutation test would only work in a narrow band.**
   - **Plan change:** the rewrite test sets `review.suggestAtLines: 50` and rewrites 30 lines of a moved 450-line file, giving numstat `30 30`.
   - Counting added plus removed (60) prompts. Counting only added (30) would not, so the "added only" mutation is caught.
   - Missing cases, now added:
     - a CRLF checkout;
     - a rename plus a reorder;
     - a committed move;
     - the subdirectory layout.

## The plan that survives

1. **New `git.moveStats(root, base, moves, env)`.** `moves` is a map from new path to old path.
   - It runs one `git diff --numstat -z -M --relative <base> -- <every from and path>`, with `env` when given.
   - It parses the rename rows (`added\tdeleted\t\0from\0to\0`) into a map from new path to `{ added, deleted }`. Binary `-` counts as 0, and plain rows are ignored.
   - With no moves, it returns an empty map and makes no git call.
   - A move that git does not pair under this narrower pathspec gets no entry, and that path is counted as it is today.
2. **`changedLineCount(root, base, paths, moved)` and `addedByKind(root, base, paths, kind, moved)`** take that map.
   - A path in it counts `added + deleted` in `changedLineCount`, and `added` in `addedByKind`, under its kind.
   - It is left out of the per-path numstat and the untracked-file loop.
   - Without the map, behaviour is unchanged.
3. **The gate** computes `moved = git.moveStats(root, base, renames, env)` inside its `withMoveIndex` callback, next to the scan, and passes it to both counts. There is one extra git call, made only when something moved.
4. **`bin/potato` `cmdSize`** calls `moveStats` without `env`, which pairs `git mv`. A plain `mv` stays unpaired, as in `potato check`, and that is listed as left.
5. **Release 0.6.10**, with a CHANGELOG entry.

## Verification that survives

All are end-to-end gate tests unless noted. Each move fixture is a 450-line file.

- **One line changed after `git mv`:** no review prompt, and the size line says `+1 source`. Fails today.
- **One line changed after a plain `mv`:** the same. Fails today.
- **The same move, committed:** the same.
- **CRLF:** `core.autocrlf true` pinned, the moved file written with CRLF and one line changed: `+1 source`.
- **A rename plus all lines reversed:** the prompt fires (numstat counts the rewrite).
- **`suggestAtLines: 50` and 30 lines rewritten after `git mv`:** the prompt fires (60 ≥ 50).
- **A new 450-line file with no move:** still prompts.
- **Subdirectory layout:** a move within `pkg/` gives `+1 source`.
- **`potato size`** after `git mv` reports `+1 source lines`.
- **Mutation:** a test must fail when each of these is done in turn:
  - drop the map in the gate;
  - count only added lines in `changedLineCount`;
  - run without `env` (a plain `mv` goes unpaired);
  - leave the moved path in the untracked-file loop (double count).
- **Then:** `npm run lint` and `npm test`.
