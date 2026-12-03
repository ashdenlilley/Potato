# Research: with potato set up in a subdirectory of a repository, the rules and the config guard silently stop working

## The problem

potato's root is the nearest directory with `.potato` or `.git` (`hooks/lib/runtime.js:117-126`), so in a monorepo it can be `pkg/` while git's top is one level up. Every path potato handles is relative to that root. Most git output is relative to the top of the repository instead:

- `git status --porcelain`;
- `git diff --name-status` and `--numstat`;
- `git log --name-only`;
- the `a/` and `b/` headers;
- `git show <rev>:<path>`.

The two forms do not match, and nothing says so. In that layout:

- **The Stop gate no longer applies the project's rules.** It reads `pkg/src/a.js` under `pkg/`, finds no lines, and still blocks on the checks it does run. The agent is told the work is fine where a rule fails.
- **`potato check` reports "clean"** (exit 0) on a changed line that breaks a rule.
- **The CI runner `.potato/check.js --base` exits 0 "clean"** on a committed violation. That is the merge gate the README tells users to put in CI.
- **A strict session that loosens `.potato/config.json` is not blocked.** The gate's "weakened checks" guard compares `pkg/.potato/config.json` with the protected glob `.potato/**` and misses.

The per-edit hook still catches rule hits, because its path comes from the tool input, not from git. That is why the cycle 4 reviewer saw sense block what the gate let through. Cycle 4's audit lists this as the most serious open item (`.potato/loop/004/4-audit.md`, "Left for the next cycle").

## Evidence

- **Path sources that are relative to the top of the repository:**
  - `hooks/lib/git.js`: `status` (line 29), `changedSince` (line 60), `renamedFrom` (line 83; cycle 4 gave it a guard that returns `null` when the prefix is not empty), `committedSince` (line 93), `changedLineCount` (line 117), `addedByKind` (line 151).
  - `hooks/lib/rules.js`: `addedLines` (around line 230) matches `+++ b/${rel}` on moves; `newSuppressions` runs `git show ${base}:${from||rel}` (line 272); `main()` reads `diff --name-status` (line 335).
  - `hooks/potato-gate.js`: `git show ${base}:.potato/rules.json` (line 54) and `git show ${base}:${c.from || c.path}` (line 146).
  - `bin/potato:367`: `git show`.
  - `hooks/lib/notes.js:32-33`: parses `+++ b/` headers.
  - `git ls-files` (`hooks/lib/rules.js:316`, `hooks/lib/map.js:11`) is relative to `cwd` already, so it is fine.
- **Reproduction 1** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\subdir-repro.js`): the same fixture, a `no-var` rule, a failing `unit` check and an edit adding `var b = 2;`, set up at the top and under `pkg/`.

  | | At the top | Under `pkg/` |
  |---|---|---|
  | Stop gate | `✗ potato rules src/a.js:2 [no-var]` | only `✗ unit`, no rules section |
  | `potato check` | exit 1, `1 violation(s)` | exit 0, `1 rule(s), 1 file(s), clean.` |

- **Reproduction 2** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\subdir-repro2.js`):

  | | At the top | Under `pkg/` |
  |---|---|---|
  | `node .potato/check.js --base main`, on a committed `var` | exit 1 | exit 0, `clean.` |
  | Strict session sets `.potato/config.json` to `{"mode":"off"}` | `✗ weakened checks … check config changed: .potato/config.json` | Stop prints nothing |

## The change

Make every path potato reads from git relative to potato's root, at the source, so callers never see the other form:

1. **`hooks/lib/git.js`:**
   - Add `--relative` to each `diff` and `log` that prints paths: `changedSince`, `renamedFrom`, `committedSince`, `changedLineCount` and `addedByKind`. Git then prints paths relative to `cwd` (= root) and leaves out changes outside it, which are not potato's to gate.
   - `status()` cannot take `--relative`. It gets the prefix once (`rev-parse --show-prefix`), keeps the paths under it and strips the prefix.
   - Remove cycle 4's guard in `renamedFrom`, which `--relative` makes unnecessary.
2. **`hooks/lib/rules.js`** (the vendored runner, built-ins only):
   - `addedLines` and `main()` get `--relative`.
   - `newSuppressions` shows `${base}:./${path}`; the `./` makes git read the path relative to `cwd`.
3. **`git show`** in `hooks/potato-gate.js:54` and `146`, and in `bin/potato:367`, uses the same `:./` form.
4. **`hooks/lib/notes.js:32`** gets `--relative`.
5. **Release 0.6.6**, with a CHANGELOG entry that says to re-run `potato init` to refresh the vendored runner. The 0.6.5 note that excluded this layout is closed.

**Not in scope:**
- making `potato init` set up a subdirectory (it already writes to whatever root it finds);
- a git older than 2.x without `--relative` (the option has existed since 1.5);
- a rename that crosses into or out of the subdirectory, which `--relative` shows as an add or a delete. Its lines read as all new, which fails closed.

## Verification

- **End-to-end tests with `.potato` under `pkg/`**, running the real hooks and the real CLI. Each must fail on today's code:
  - the Stop gate shows `✗ potato rules … src/a.js:2 [no-var]`;
  - `potato check` exits 1;
  - `node .potato/check.js --base <branch>` exits 1 on a committed violation;
  - a strict session that loosens `pkg/.potato/config.json` is blocked with "weakened checks";
  - a `git mv` inside `pkg/` excuses the old lines in both the sense hook and the gate. This replaces the null-guard test from cycle 4 with the real behaviour; the case with the colliding move outside `pkg/` stays, and must still block.
- **The existing suite stays green** for the layout at the top: `npm run lint` and `npm test`.
- **Mutation checks:** remove `--relative` from each site in turn, and remove the prefix strip in `status()`; a test must fail each time.
