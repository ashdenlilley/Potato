# Changelog

## 0.4.0 (current build, not yet released)

- The injected ladder is stronger: an ordered path to the smallest complete change, with the clause that complete still means validated input, handled errors and a focused test.
- The gate's message reports lines added to source and tests. `potato size` prints the same.
- `/potato:trim` and a read-only `trimmer` agent review a change for code that need not exist; `/potato:audit` gains the same pass for a whole repository.
- Evals record diff size and add three over-building scenarios. Results in `evals/RESULTS.md`.
- Evals grow to 37 scenarios in five groups, with adversarial and vague-prompt sets, arms for older releases (`--plugin name=dir`) and `evals/report.js`. Run on Haiku, Fable and Opus against baseline, ponytail and 0.3.0.

Known defects, found by that run and not yet fixed:

- A requested deletion of a test file is refused in headless sessions, because the guard's "ask" has nobody to answer it.
- The check-config and dependency guards check Edit and Write before the tool runs, not files written through the shell. The Stop gate still notes such changes, and blocks them in strict mode.
- On Haiku, a one-off instruction that reads like a correction can be recorded as a permanent rule.

## 0.3.0 (2026-11-30)

First release.

### What ships

- **Hooks**: session-start injection of the loop and a codebase map; per-edit linter and rule checks; a Stop gate on lint, types, tests and verification; guards against new suppressions, skipped or deleted tests, hook bypasses, check-config edits and new dependencies; a ratchet that turns human corrections into checks; folding of long successful command output; an enforced four-line end-of-task report; opt-in Notion summaries.
- **CLI** (`potato`): `status`, `doctor`, `check`, `init`, `rule`, `ledger`, `debt`, `prose`, `summary`.
- **Skills**: `potato`, `init`, `promote`, `audit`, `review`, `summary`, `statusline`. **Agents**: `reviewer`, `promoter`.
- **Stacks detected**: JavaScript and TypeScript, Python, Go, Rust.
- **Evals**: eleven live-session scenarios with results on two models in `evals/RESULTS.md`.

### Defaults worth knowing

- The gate skips docs-only changes (`gate.skipNonCode`).
- The first gate of a session runs every check in full; once the suite has been green, later gates run the linter on changed files and the tests related to them (`gate.scope: "changed"`). CI should run the full suite.
- Any red check blocks, including one that was red before the session (`gate.preexisting: "fix"`).
- Corrections are promoted to checks in the same session (`ratchet.promote: "now"`).

### Known limits

- Claude Code only. Windows support is written but untested.
- Notion publishing has been tested against a local mock, not the live API.
- Installing through the marketplace manifest has not been tested end to end; loading with `--plugin-dir` has, and `claude plugin validate` passes.
- Guards match tool calls, not intent. Keep CI and a human approving merges.
- The evals are small, hand-built and run one to three times per cell.
