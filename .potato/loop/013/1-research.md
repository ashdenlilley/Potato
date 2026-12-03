NOTHING WORTH DOING

# Research: what is left after twelve cycles is below the bar for a change unattended

I re-read the open items the audits of cycles 7 to 12 carried forward, and probed the two that looked as if they might hide a fail-open. None of them is a defect a user is likely to meet that would be worth the risk of a change made with nobody watching. Each needs either a very unusual setup, or a design decision that belongs to the human. Two were already fixed by later cycles.

## The remaining items, and why each stays

1. **The per-edit hook compares file-name case exactly on Windows** (`hooks/lib/runtime.js:288-296`, `hooks/lib/git.js:193`, `:196`). Probed this cycle.
   - The one way it could fail open: a file already dirty when the session started is edited through a path whose file-name case differs from git's. `touched.includes(c.path)` is then false, and the file stays "preexisting" and out of the gate's view.
   - `path.relative` on Windows already ignores case in the root part, so only the file name itself matters.
   - Agents use the paths that Glob, Read and git print, which carry git's case. That takes two unusual conditions at once.
   - A fix means case-folding paths throughout session tracking: a wide change for a rare case.
2. **`git.git` and `showAll` read a failed git call as empty output** (`hooks/lib/git.js:11-14`, `:120`).
   - The realistic failures are covered elsewhere:
     - a command line too long (cycles 9 and 10 removed path lists from it);
     - a missing base (`validBase`);
     - an output buffer limit, which needs more than 64 MB of diff for test files or moved files.
   - Making every caller say "did not run" touches every git call in the hooks, for failures no one has shown can happen.
3. **The notebook reader** (`hooks/potato-guard.js:46`) uses a bare `JSON.parse`. Only a notebook with a BOM is affected, and Jupyter does not write one. The Stop gate's line scan is the backstop (cycle 11).
4. **The temporary index can leak when a hook is killed** (cycle 7).
   - The copy exists only around the diff and scan step of a Stop, not while the checks run, so a timeout rarely lands inside it.
   - What leaks is one copy of the index in the OS temp directory.
5. **An invalid `POTATO_MODE` falls back to `gate` without a word** (`hooks/lib/runtime.js:258-259`).
   - `POTATO_MODE` is not documented for users: it does not appear in `README.md` or `skills/`.
   - The fallback is `gate`, which still blocks.
   - An invalid mode in `.potato/config.json`, the documented route, is already reported (cycle 3).
6. **The sense hook ignores `scan.error`.** A broken `.potato/rules.json` is told to the human once per session by the Stop gate (`hooks/potato-gate.js:409`), and CI fails on it (cycle 2). The per-edit hook repeating it would add noise, not a check.
7. **A plain `mv` in `potato size` and `potato check`** reads as new lines. Pairing untracked files without a session baseline risks pairing a file that was never moved, which is the fail-open cycle 7's challenge warned against. The Stop gate, which has the baseline, already pairs them correctly.
8. **Moves past `diff.renameLimit`** are counted in full. That is git's own limit: thousands of files in one move. It errs towards asking for a review, not towards hiding one.
9. **The `potato check` count line on a rules error.** It is cosmetic: the command already exits non-zero and names the error (`bin/potato:192`).
10. **The stale-runner message reaches agents that run `doctor`, and `potato status` does not show it** (cycle 12).
    - The text addresses the human.
    - An agent that runs `potato init` itself changes a protected file, which the Stop gate reports ("check config changed").
    - Adding it to `status` is cosmetic.

## Why stop here rather than take the least bad of these

The loop's own rule is that a change with nobody watching must be worth its risk. Cycles 7 to 12 each fixed something a user would plausibly hit:
- a plain `mv` failing the gate;
- a moved test hiding its lost assertions;
- false review prompts on moves;
- argv overflows silently dropping counts and notes;
- a BOM'd `package.json` turning detection and the dependency check off;
- CI silently running an old runner.

What is left is either rare, cosmetic, or a design choice, such as case-folding session paths or a git-failure policy for every hook. Those choices belong to the human, not to an unattended loop.

## Verified this cycle

- **Read:** the open-item lists in `.potato/loop/007/4-audit.md` through `.potato/loop/012/4-audit.md`.
- **Read:** `git.sessionChanges` (`hooks/lib/git.js:189-197`) and `runtime.recordTouched` and `relTo` (`hooks/lib/runtime.js:288-296`, `:401-404`), to see whether the case item could fail open. It can, but only under the two conditions above.
- **Searched** `README.md` and `skills/` for `POTATO_MODE`, with no match.
