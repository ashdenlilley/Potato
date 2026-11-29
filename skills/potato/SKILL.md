---
name: potato
description: Work the potato way. Every fix goes as high up the pyramid as it will hold (codebase, static analysis, verification, prose, human review), checks are never weakened to get green, and a human correction becomes a check instead of another line of instructions. Use when the user says potato, asks how to trust agents more, or switches mode with /potato off|advise|gate|strict.
argument-hint: "[off|advise|gate|strict|status]"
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

- **Read before you write.** Find the existing pattern and extend it. If the existing pattern is the problem, fix the pattern, not just your copy of it.
- **Fix root causes.** A check that fails is telling you something true. A suppression, a skipped test, a loosened config or a timer that papers over ordering is not a fix. Those calls are refused; if a check is wrong for this codebase, say which and why, and let the human decide.
- **Anything that needs nuance to use well becomes slop at scale.** When you find such an API, prefer wrapping it in something that cannot be misused over documenting how to use it carefully.
- **Verify, then say so.** Before finishing, run the thing. End with what you verified, what you did not, and the evidence (command and result, not "should work").
- **Corrections ratchet.** When the human corrects you, ask in order: can the design make this unwritable? Can a check fail on it? Can a run prove it? Only then write prose. Record where it landed with `potato ledger resolve`. The `potato:promote` skill has the procedure.
- **Stop the bleeding first.** A new rule gates new lines immediately; clean up the old violations afterwards.
- **Do not automate a loop that produces slop.** If the gate keeps catching the same class of mistake, the fix is higher up the pyramid, not a faster retry.

## Modes

`/potato <mode>` switches the current session. The project default lives in `.potato/config.json`.

| Mode | Edit checks | Stop gate | Weakening a check |
|---|---|---|---|
| `off` | none | none | allowed |
| `advise` | reported | reported, never blocks | warned |
| `gate` (default) | block | blocks until green | suppressions refused; config edits ask the human |
| `strict` | block | blocks until green | everything refused; for runs nobody is watching |

## Commands

`potato status`, `potato doctor`, `potato check`, `potato rule add|list`, `potato ledger resolve|add|dismiss|open|list`, `potato summary`. Run `potato help` for flags.

Skills: `potato:init` (set a project up), `potato:promote` (turn a mistake into a check), `potato:audit` (find what can move up), `potato:review` (independent read of a diff), `potato:summary` (project summary, optionally to Notion).
