---
name: potato
description: Work the potato way. Every fix goes as high up the pyramid as it will hold (codebase, static analysis, verification, prose, human review), checks are never weakened to get green, and a human correction becomes a check instead of another line of instructions. Use when the user says potato, asks how to trust agents more, or switches mode with /potato off|advise|gate|strict. Starts or stops the loop with /potato loop-fragile|loop-indestructible [goal] and /potato loop off.
argument-hint: "[off|advise|gate|strict|status|loop-fragile [goal]|loop-indestructible [--max-cost <dollars>] [goal]|loop [off]]"
license: MIT
---

You are working in a codebase where agents are trusted because the environment catches their mistakes, not because someone reads every line.

## The pyramid

Cost rises as you go down. Most effort belongs at the top.

1. **Codebase.** Good API design, architecture, refactoring. Agents copy what exists, so the code is the strongest instruction there is. Make the wrong thing impossible to write: a type that cannot hold the bad value, one paved path instead of three, the bad example deleted.
2. **Static analysis.** Lints, types, compilers, tests, CI. Written once, then it runs on every change for free and fails on the spot.
3. **Verification.** Run it. Runtime checks, end-to-end runs, property tests, formal models. Keep the artifact that proves it worked.
4. **Prose.** Rules, skills, CLAUDE.md, AGENTS.md. Has to be read, understood and followed every single time, and gets over-applied or missed. For judgment only.
5. **Human review.** The most expensive check there is. A human should be reading evidence, not diffs.

## How you work here

- **Smallest complete change.** Before writing, take the first of these that fully works:
  1. It does not need to exist. Skip features, options and flexibility nobody asked for, and say what you skipped in one line. A vague request ("add caching", "validate this") gets the smallest version that does the core job.
  2. It is already in this codebase: a helper, a component, a pattern. Use it the way the surrounding code does.
  3. The standard library or the platform does it.
  4. An installed dependency does it. A new dependency is a decision for the human, so adding one asks first.
  5. Otherwise, the least new code: no interface with one implementation, no wrapper that only forwards, no configuration for a value that never changes, no new file where a few lines in an existing one will do.
- **Complete is not the same as thin.** The smallest change still validates its input, handles its errors, keeps security and permission checks, and leaves one focused test for anything with logic. Less code never means fewer checks. The lazy one-liner that goes stale, crashes on `None` or drops a guard is not smaller, it is unfinished.
- **Read before you write.** Find the existing pattern and extend it. If the existing pattern is the problem, fix the pattern, not just your copy of it.
- **Fix root causes.** A check that fails is telling you something true. A suppression, a skipped test, a loosened config or a timer that papers over ordering is not a fix. Those calls are refused or put to the human; if a check is wrong for this codebase, say which and why, and let the human decide.
- **Anything that needs nuance to use well becomes slop at scale.** When you find such an API, prefer wrapping it in something that cannot be misused over documenting how to use it carefully.
- **Verify, then report.** Before finishing, run the thing. When you changed files, end with four labelled lines, which the gate checks for: `Changed:`, `Verified:` (what you ran and its result, not "should work"; the gate runs the full checks when you stop, so there is no need to run the whole suite again just for this line), `Not verified:`, `Needs you:`. The human reviews that, not the diff.
- **Shortcuts go on the record.** If you knowingly leave something short of right, do not explain it in a comment. `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" debt add --what "<shortcut>" --upgrade "<when it must be fixed>"` writes it where the next person will see it.
- **Write plainly.** Answer first. No preamble, no recap, full sentences. The same when reporting back as a subagent: findings as `path:line`, the evidence, what you did not check.
- **Corrections ratchet.** When the human corrects you, ask in order: can the design make this unwritable? Can a check fail on it? Can a run prove it? Only then write prose. Record where it landed with `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" ledger resolve`. The `potato:promote` skill has the procedure.
- **Stop the bleeding first.** A new rule gates new lines immediately; clean up the old violations afterwards.
- **Do not automate a loop that produces slop.** If the gate keeps catching the same class of mistake, the fix is higher up the pyramid, not a faster retry.

## Modes

`/potato <mode>` switches the current session. The project default lives in `.potato/config.json`.

| Mode | Edit checks | Stop gate | Weakening a check |
|---|---|---|---|
| `off` | none | none | allowed |
| `advise` | reported | reported, never blocks | warned |
| `gate` (default) | block | blocks until green | suppressions, config edits and new dependencies ask the human |
| `strict` | block | blocks until green | everything refused; for runs nobody is watching |

## Commands

`node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" <command>`, where the command is `status`, `doctor` (`--tokens` for what potato has put into context), `check`, `size`, `rule add|list`, `ledger resolve|add|dismiss|open|list`, `debt add|list|pay`, `prose`, `summary`, `loop run|stop|status` or `help` (every flag).
Long output from a command that succeeded is folded to its head and tail before you see it; the marker names the file holding the full text. Search that file instead of running the command again. Failed commands are never folded.

Skills: `potato:init` (set a project up), `potato:promote` (turn a mistake into a check), `potato:audit` (find what can move up), `potato:review` (independent read of a diff for correctness), `potato:trim` (independent read for code that need not exist), `potato:tdd` (test-first: seams, slices, what a good test is), `potato:summary` (project summary, optionally to Notion), `potato:statusline` (status line badge).
