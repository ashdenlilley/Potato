---
name: tdd
description: Build a feature or fix a bug test-first. Name the seams, then one failing test and one minimal change per slice. Use when asked for TDD, red-green or a test-first fix, or when the potato gate reports "tdd".
license: MIT
---

The hooks hold what a hook can: every prompt is reminded of this, the Stop gate refuses a logic change that comes with no test change, and the loop names its seams before it researches. This page is the judgment they cannot check.

1. **Name the seams first.** A seam is a public boundary where behaviour shows without reaching inside: a command, an exported function, an endpoint, a hook's input and output. Before the first test, list the seams you will test at, one line each on what a test there catches and what it misses, and carry on. No test goes at a seam you did not name. With `"tdd": { "confirm": true }` in `.potato/config.json`, get the human's yes to the list before the first test. Take names from `GLOSSARY.md` and the ADRs where the project has them. In the loop the `potato:adversary` subagent confirms the seams, whatever `tdd.confirm` says.

2. **One slice at a time.** Write one test, run it, and see it fail for the reason you expected. Write only the code that passes it. Then the next slice, shaped by what this one taught you. Tests written in bulk before any code describe behaviour you imagined.

3. **Leave refactoring out.** It belongs to review (`potato:review`, `potato:trim`), once the slice is green.

A test worth keeping reads as a specification ("a user can check out with a valid cart") and survives a rewrite of the code behind it. Two kinds do not:

- **Coupled to the implementation.** It mocks an internal collaborator, calls a private function, or checks through a side channel such as reading the database. It breaks on a refactor that changed no behaviour.
- **Tautological.** Its expected value is computed the way the code computes it, so the two can never disagree. Expected values come from a literal, a worked example or the spec.

When no test can hold a change (a rename, a pure refactor, generated code), put that on the record: `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" debt add --what "no test: <why>" --upgrade "<when it needs one>"`. The gate then passes that change, and only that one.

`"tdd": { "enabled": false }` in `.potato/config.json` turns the layer off.

Adapted from Matt Pocock's [`tdd` skill](https://github.com/mattpocock/skills/blob/main/skills/engineering/tdd/SKILL.md) (MIT).
