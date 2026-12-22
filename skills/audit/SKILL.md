---
name: audit
description: Audit a repository against the pyramid and rank what can move up. Finds rules stuck in prose that could be checks, bad examples agents will copy, missing lint, type, test and verification layers, and checks that never fire. Use when asked how to trust agents more in this repo, to reduce review load, to audit the harness, or to shrink CLAUDE.md or AGENTS.md.
argument-hint: "[path or area to focus on]"
context: fork
license: MIT
---

Find where this repository relies on prose or people for something code or a check could hold. Report a ranked list; change nothing unless asked.

## Gather

1. `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" status`, then the same with `doctor`: the gate, the gaps, how long each check takes, whether the baseline is green.
2. `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" prose`: dead references, duplicated lines, files over budget, and every line that reads as a hard rule. Then read the prose files it does not cover: skills, CONTRIBUTING, style guides.
3. `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" ledger list` and the same with `debt list`: where past lessons landed, and which shortcuts are still open.
4. The CI workflow: what runs there that the gate does not, and the reverse.
5. A sample of recent history (`git log --oneline -50`, a few reverted or "fix" commits): what kind of mistake recurs.

## Classify every prose rule

For each rule-like line in the instruction files, decide which it is:

- **Checkable.** A pattern, an import, a naming or location convention, "always/never X". Name the mechanism: a type, a lint entry, a potato rule (give the pattern), a test.
- **Designable.** Exists only because an API is easy to misuse. Name the wrapper or type that removes the choice.
- **Judgment.** Truly needs context. Stays, in the narrowest file that applies.
- **Dead.** Describes code that no longer exists, repeats what the code shows, or is never relevant. Delete.

## Look for what agents will copy

Search for the workarounds that multiply: dependencies that duplicate each other or the standard library, existing suppression comments, skipped tests, timers used for ordering, `any` and untyped escapes, duplicated helpers, two ways of doing the same thing, comments explaining why a problem was not solved. Count each. One conventional way per job; every second way is a future inconsistency.

## Look for what does not need to exist

Code that nobody needs is cost on every future task: it is read, copied and kept working. For the whole repository, launch the `potato:trimmer` subagent (read-only) and ask for a ranked list, or look yourself for:

- interfaces, base classes, factories and wrappers with one implementation or one caller;
- options, flags and configuration nobody sets (search for the readers, then the writers);
- helpers that duplicate each other, the standard library, or an installed dependency;
- dependencies imported in one place for something a few lines would do;
- exported functions and files with no inbound reference.

Each item needs evidence that it is unused, and none may be a check: validation, error handling, security and tests of real logic are not bloat. Rank by lines removed.

## Check the checks

- A layer that is missing entirely (no linter, no types, no tests, no runtime verification).
- Checks too slow to run on every stop (anything over a couple of minutes belongs in `verify` or CI, with a faster one in front).
- Checks that pass vacuously: a test script that matches no files, a linter with every rule off, a typecheck with `strict` disabled.
- Sensors that never fire. If the ledger and the gate show no catches, ask whether quality is high or detection is absent.

## Report

A table, highest leverage first. Leverage is how often the mistake occurs times how far up the item moves it.

| # | Finding | Now at | Move to | How | Effort |
|---|---|---|---|---|---|

A second table for what can be deleted: what, where, the evidence it is unused, lines saved.

Then: the three to do first, with the exact commands or edits. Then: what you could not assess and why.

Offer to apply the top items with `potato:promote`. Shrinking a prose file is a result worth stating: lines before, lines after.
