# Research: the per-edit check blocks the agent on old lines of a moved file

## The problem

After a `git mv`, every edit to the moved file is blocked by the per-edit hook (`hooks/potato-sense.js`). It lists rule violations that were already in the file before it moved. The Stop gate, run on the same tree, correctly sees those lines as moved, not new, and is green.

So the two checks disagree, and the agent is told to "fix the root cause now" for lines it did not write. It will either clean up old violations it was not asked to touch, which turns a move into a wide diff, or it will work around the block. Moving files is a routine refactor. Old violations are expected to exist, because a new rule gates only new lines by design ("stop the bleeding first"). Cycle 1 fixed this for the gate and the CI runner and left the per-edit hook as a stated gap (`.potato/loop/001/2-challenge.md` objection 6, `001/4-audit.md`, and the "left" lists of `002/4-audit.md` and `003/4-audit.md`). No challenge refuted it.

## Evidence

- `hooks/potato-sense.js:30-32` scans the edited file with `rules.scanFiles(root, [rel], { mode: 'added', base })` and passes no `renames`. In gate and strict mode, any hit becomes `decision: 'block'` (`hooks/potato-sense.js:53-57`).
- `hooks/lib/rules.js:306-307`: without `o.renames[rel]`, `addedLines` diffs `base -- rel`. A path that did not exist at `base` comes back as all lines added.
- The gate passes the renames: `hooks/potato-gate.js:114-118`. It builds them from `git.sessionChanges`, which follows renames through `git.changedSince` (`hooks/lib/git.js:55-74`, `diff --name-status -z -M`).
- **Reproduction:** `C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\sense-move-repro.js`.
  - **Setup:** a committed `src/old.js` holding `var legacy = 1;`, and a `no-var` rule in `.potato/rules.json`. After SessionStart, the file is moved with `git mv src/old.js lib/old.js` and a clean line is appended.
  - **The sense hook prints:** `{"decision":"block","reason":"potato: lib/old.js fails a check. … lib/old.js:1  [no-var] Use const or let.\n    var legacy = 1;"}`
  - **The Stop gate on the same tree prints:** `potato ✓ unit (1.1s) · +3 source, +0 test lines in 1 file`, which is green.

## The change

In `hooks/potato-sense.js`, pass the edited file's rename to `scanFiles`, the same way the gate does. The cost is the main question: this hook runs on every edit, and a full `diff -M` over the tree on every edit is too slow in a large repository. So:

1. Ask git whether `rel` existed at `base`: `git cat-file -e <base>:<rel>`, one cheap call. If it did, nothing moved there, and the scan runs as it does today.
2. Only when the path is new at `base`, run `git.changedSince(root, base)` and take the entry whose `path` is `rel` and that has a `from`. Pass `{ [rel]: from }` as `renames`.

A small helper in `hooks/lib/git.js`, such as `renamedFrom(root, base, rel)` (returning the old path or `null`), keeps the sense hook to one line, and it sits next to `changedSince`, which it reuses.

**Out of scope, said in the build note:**
- **A plain `mv` (untracked new path):** the gate does not pair it either (`001/2-challenge.md` objection 2).
- **The gate's "+3 source lines" summary** counts a moved file as all new (`hooks/lib/git.js:139`, `--no-renames`). It is cosmetic.

## Verification

- **A new end-to-end test in `tests/hooks.test.js`** (or wherever the sense tests live) that mirrors the reproduction. It runs the real `potato-sense.js` with real stdin on a `git mv`'d file that holds an old violation, plus a clean edit:
  - There is no `block` and no `potato rules` section.
  - A new violation written into the moved file is still blocked, and names only the new line.
  - It fails on today's code.
- **Existing tests stay green:** the sense tests for a new file and an edited file are unchanged.
- The reproduction script shows sense and the Stop gate agree.
- `npm run lint` and `npm test`.
