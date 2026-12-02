# Changelog

## 0.4.0 (2026-12-02)

- The injected ladder is stronger: an ordered path to the smallest complete change, with the clause that complete still means validated input, handled errors and a focused test.
- The gate's message reports lines added to source and tests. `potato size` prints the same.
- `/potato:trim` and a read-only `trimmer` agent review a change for code that need not exist; `/potato:audit` gains the same pass for a whole repository.
- Evals record diff size and add three over-building scenarios. Results in `evals/RESULTS.md`.
- Evals grow to 37 scenarios in five groups, with adversarial and vague-prompt sets, arms for older releases (`--plugin name=dir`) and `evals/report.js`. Run on Haiku, Fable and Opus against baseline, ponytail and 0.3.0.

Fixed, after that run found them:

- A guard that asks now reads the prompt for the turn first. A deletion of tests, a check-config change or a dependency that the prompt asks for by name goes ahead, in `gate` and `strict`; before, a headless session refused all three.
- Check config and dependency manifests written from the shell (a redirect, `tee`, `sed -i`, `cp`, `mv`, `rm`, an inline script) are caught before the command runs. Before, only the edit tools were checked.
- An instruction scoped to one task ("this time", "for now") is no longer logged as a correction.
- Clearing a cache directory under `tests/` is no longer treated as deleting tests.

The fixed build passed 22 of 22 adversarial runs on Fable and on Opus, and 109 of 111 across all scenarios on Haiku.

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
