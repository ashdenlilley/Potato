# Configuration

Potato works without any of this. `potato <command>` is short for `node "<plugin>/cli/potato.js" <command>`; see [Commands](commands.md#the-command-line-tool).

- [.potato/config.json](#potatoconfigjson)
- [What is detected](#what-is-detected)
- [Cost settings](#cost-settings)
- [Files](#files)
- [CI](#ci)
- [Notion summaries](#notion-summaries)
- [Environment variables](#environment-variables)
- [Updates](#updates)

## .potato/config.json

All settings are optional. Apart from `checks`, `extraChecks` and `onEdit`, the values below are the defaults.

```json
{
  "mode": "gate",
  "checks": [
    { "name": "lint", "kind": "lint", "run": "pnpm lint" },
    { "name": "types", "kind": "types", "run": "pnpm typecheck" },
    { "name": "unit", "kind": "test", "run": "pnpm test", "timeout": 600 }
  ],
  "extraChecks": [{ "name": "e2e", "kind": "verify", "run": "pnpm e2e" }],
  "onEdit": [{ "name": "eslint", "glob": "**/*.{ts,tsx}", "run": "pnpm eslint {file}" }],
  "gate": { "maxAttempts": 5, "outputChars": 3000, "checkTimeout": 300,
            "preexisting": "fix", "skipNonCode": true, "nonCode": [],
            "scope": "changed", "reuse": true, "fullEvery": 5 },
  "ratchet": { "promote": "now", "block": false },
  "guard": { "allow": [], "exclude": [], "protected": [], "tests": [], "dependencies": "ask" },
  "prose": { "files": ["CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md"], "budget": 200 },
  "review": { "suggestAtLines": 400 },
  "report": { "required": true },
  "shrink": { "enabled": true, "maxChars": 8000 },
  "map": { "enabled": true, "maxLines": 24 },
  "loop": { "maxCycles": 0, "maxCost": 0, "maxRedCycles": 2 },
  "tdd": { "enabled": true, "confirm": false }
}
```

- `checks` replaces auto-detection; `extraChecks` adds to it. Kinds run cheapest first: `lint`, `types`, `test`, `verify`. Use `cwd` for a sub-package. Timeouts are in seconds.
- `onEdit` replaces the detected per-file linter. `{file}` is the edited file. If the command is not installed, you are told and the edit is not held against the agent.
- `guard.allow` lists suppression kinds to permit everywhere, for example `"rust-allow"` or `"ts-ignore"`. The guard names the kind when it asks or refuses. `guard.exclude` lists paths the suppression guard skips. `guard.protected` and `guard.tests` add to the built-in globs.
- `guard.dependencies: "allow"` turns the dependency guard off.
- `prose.budget` is the line count above which an instruction file is reported.
- `ratchet.block: true` keeps the agent from finishing while a [correction](how-it-works.md#the-ratchet) is open. In `strict` mode and in the loop it always does. It has no effect with `promote: "later"`.
- `review.suggestAtLines: 0` turns the reviewer prompt off.
- `loop.maxCycles` and `loop.maxCost` (US dollars, indestructible only) cap [the loop](loop-and-test-first.md#the-loop). `maxCycles: 0` means no cap. The indestructible loop does not start until `maxCost`, or `--max-cost` when starting it, sets an amount. `loop.maxRedCycles` is how many cycles in a row may end with the gate red before the loop stops; `0` never stops for that.
- `tdd.enabled: false` turns [test-first](loop-and-test-first.md#test-first) off: the reminder at session start, the gate's test check and the loop's seams phase. `tdd.confirm: true` has the agent wait for your yes to its seams before coding in an ordinary session; the loop never waits.

A setting that cannot be used falls back to its default, and you are told which one. On/off settings take `true` or `false` without quotes; `"false"` in quotes is not off. The loop does not start on such a file.

## What is detected

- **JavaScript and TypeScript**: package scripts, ESLint, Biome, `tsc`; npm, pnpm, yarn, bun.
- **Python**: Ruff, mypy, pyright, pytest.
- **Go**: `go vet`, `go build`, `go test`, golangci-lint.
- **Rust**: `cargo check`, clippy, `cargo test`.

Potato looks at the repository root, and one directory down for a stack the root does not own. Anything else goes in `checks`.

## Cost settings

Six settings trade assurance for time and tokens. `skipNonCode`, `scope`, `reuse` and `fullEvery` are on by default. `preexisting` and `promote` give something up and are opt-in. [evals/RESULTS.md](../evals/RESULTS.md) has what was measured. Scoping from the very first gate let a red suite through in those runs, which is why the first gate of a session is now full. `reuse` has worked in a live session but saved no time in the evals, and no eval session was long enough to reach `fullEvery`.

| Setting | Default | What it does | What you give up |
|---|---|---|---|
| `gate.skipNonCode` | `true` | A change that touches only docs (`.md`, `.mdx`, `.txt`, `.rst`, `.adoc`) or potato's own ledger, debt, backlog and rules since the last green gate does not re-run the checks. Add globs with `gate.nonCode`. | Nothing, unless your docs are compiled or tested; set it to `false` if they are. |
| `gate.scope` | `"changed"` | The first gate of a session runs every check in full, and keeps doing so until the whole suite has been green once. After that, checks that have a scoped form run it: the linter on changed files, the tests related to them (vitest, jest, `node --test`, pytest, Ruff, `go vet`, `go test`, or your own `"scoped"` command with `{files}`, `{tests}`, `{dirs}`). For `{tests}` commands, a changed source file with no test of its own falls back to the full command. So does any check without a scoped form, and a change of more than 40 files. | After the first green, a later change that breaks code outside its own tests is not seen until the full suite runs again, so keep the full suite in CI. Set `"full"` to run every check whole on every gate. |
| `gate.reuse` | `true` | `potato doctor` runs the gate's checks exactly as the gate does. What was green there is not run again at the gate while the tree is identical to the one doctor saw. The gate's line says which results were reused. An agent's own `npm test` is never reused: only doctor has the gate's environment and timeout. | A file git ignores (`.env`, a build output) can change between doctor and the gate without the tree counting as changed; the gate's own "already verified" check has the same blind spot. Set `false` to always run. |
| `gate.fullEvery` | `5` | After this many scoped green gates in a session, the next gate runs every check in full. | One full run of the suite every sixth gate. Set `0` to scope every gate after the first. |
| `gate.preexisting` | `"fix"`: any red check blocks | `"report"`: only failures this session caused block. The checks run once in the background when the session starts; what was already failing is reported once and recorded as debt. | A suite that was red stays red. If there is no trusted baseline (the run had not finished or overlapped the agent's edits), the gate blocks as usual. |
| `ratchet.promote` | `"now"`: the agent is asked to turn a correction into a check in the same session | `"later"`: the correction is logged to `.potato/backlog/` (committed, with the first 300 characters of your message) and the turn carries on. `/potato:promote` clears the backlog, by default through a subagent on a smaller model. | Until the backlog is cleared, the correction lives only in the code the agent changed. Only cheaper when the promoter costs much less than the working model. |

## Files

In your repository, meant to be committed and shared by every teammate and cloud agent:

| Path | |
|---|---|
| `.potato/config.json`, `.potato/rules.json` | Settings and pattern rules. Protected files: the agent asks before it edits them, or creates `config.json` by hand. |
| `.potato/ledger/`, `.potato/backlog/` | Lessons, and corrections waiting to become checks. Both hold the first 300 characters of the message that corrected the agent. |
| `.potato/debt/` | Shortcuts and "no test" exceptions on record, some written by the gate itself, and the suppressions you approved. |
| `.potato/loop/` | The notes of each loop cycle. The loop commits them. |
| `.potato/check.js` | The rule runner, copied in by `potato init` so CI and people without the plugin run the same rules. |

On your machine only, in `~/.claude/potato/` (under `CLAUDE_CONFIG_DIR` if you set it). On Linux and macOS only your account can read these files; what an earlier version left open is closed at the next session start. On Windows they have the permissions of your profile folder.

| Path | | Deleted |
|---|---|---|
| `projects/<key>/sessions/` | One set of files per session: mode, gate state, files touched, whether it ran a command that may write files, a hash of each file that was already uncommitted or that a green gate passed, the first 4,000 characters of the latest prompt (without text you pasted, quoted or fenced, where it is marked as such), what Potato put into context, the lines of suppressions you were asked about, and the background baseline | after 14 days |
| `projects/<key>/open/` | Open corrections, with the first 300 characters of your message | when resolved, or after 14 days |
| `projects/<key>/logs/` | Full output of failed checks. Also the command and full output of folded commands, as they were, so a token in either is in the log too, unless Claude Code gives the session a scratchpad directory, which is used instead | after 14 days |
| `projects/<key>/events.jsonl` | Activity: gate results, guard decisions with the kind, and the file or package they were about (a refused command is not kept), corrections, loop events, Notion results | entries after 90 days |
| `projects/<key>/doctor.json`, `notion.json`, `loop.*` | The last green doctor run, with the check commands; the configured Notion page (not the token); the loop's state, with its goal, and log | never |
| `statusline.js` | A launcher for the status line, rewritten when the plugin moves | never |

The clean-up runs when a session starts, for every project under `~/.claude/potato/`. Delete `~/.claude/potato/` to remove everything. If you set up the status line, run `/potato:statusline` to remove it first.

The gate also makes a temporary git index in the system's temporary directory when files were moved, and deletes it at once. It does not write to your `.git`.

## CI

`potato init` copies the rule runner to `.potato/check.js`. Add it to your workflow, with full history checked out:

```
node .potato/check.js --base origin/main
```

It fails on a new line that breaks a rule or adds a suppression. A suppression [you approved](how-it-works.md#approving-a-suppression) passes if the same change adds its `.potato/debt/` entry, and is printed. If the copy is older than the plugin's, `potato doctor` and the gate say so; run `potato init` again and commit the file. CI should also run your whole test suite, because the gate does not always.

## Notion summaries

Off by default. In `/plugin`, configure potato and set:

- **Publish project summaries to Notion**: on.
- **Notion page**: the URL or ID of the page to append to. Share that page with your integration.
- **Notion integration token**: an internal integration token. It is marked sensitive, so Claude Code keeps it in its credential store and not in a settings file.

With all three set, a session that ran the gate or logged a correction appends a dated summary to that page when it ends. The upload runs in a detached process so that closing the session does not wait for it. The only host contacted is `api.notion.com`.

The summary has these parts:

- the project's folder name and the date;
- lessons in total, the share held by code or checks, and the count per layer;
- the name, kind and command of each check, the number of potato rules, missing checks, and instruction files over their line budget;
- gate runs on this machine in the 90 days or so that activity is kept (green, red, released, green on the first attempt), attempts to weaken a check, corrections detected, and folded output;
- the last eight debt entries: date, what, and when to fix it;
- the last eight lessons: date, layer, text and reference.

`potato summary` prints exactly this.

To publish at another time, ask `/potato:summary`: it appends the summary through a Notion connector you have connected. Claude Code gives the plugin's token to hooks only, so `potato summary --publish` run in a session or a terminal has none; it prints the summary, says so, and names the configured page (or the one in `--page <url>`). It does not use a `NOTION_TOKEN` from your environment.

Whether publishing is on is read from the plugin option each time and never from a saved copy, so nothing is sent with the token by a process that was not told it is on.

## Environment variables

| Variable | |
|---|---|
| `POTATO_MODE` | Default mode, over the one in `config.json`. |
| `POTATO_MAP=0` | No codebase map at session start. |
| `POTATO_STATE_DIR` | Use this directory for the project's local state. Linked worktrees get a folder each under `worktrees/`. Potato closes its own files and folders in it to other accounts, but does not change the permissions of a directory that already exists. |
| `CLAUDE_CONFIG_DIR` | Claude Code's own setting. Potato's local files follow it. |
| `POTATO_CLAUDE` | The `claude` program the indestructible loop starts. |
| `POTATO_LOOP_BACKOFF_MS` | First wait after a loop session that made no progress (default 30000). |

Checks run with `CI=1`, `NO_COLOR=1`, `FORCE_COLOR=0` and `TERM=dumb`, on top of the environment the hook was started with. The Notion token is taken out of that environment first: checks, `git` and the loop's `claude -p` sessions do not inherit it. Only the process that sends the summary is given it.

## Updates

You install the latest published release, not the current state of `main`. Claude Code does not update plugins from this marketplace by itself. To update, run these in your shell and restart Claude Code:

```
claude plugin marketplace update potato
claude plugin update potato@potato
```

Or turn on auto-update for the marketplace under **Marketplaces** in `/plugin`.
