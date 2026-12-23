# Commands

## In Claude Code

| Command | |
|---|---|
| `/potato [mode]` | Show status, or switch mode (`off`, `advise`, `gate`, `strict`). |
| `/potato loop-fragile [goal]`, `/potato loop-indestructible [--max-cost <dollars>] [goal]` | Start [the loop](loop-and-test-first.md#the-loop). The second needs a cost cap. |
| `/potato loop [status]`, `/potato loop off` | Show the loop, or stop it and end its running session. |
| `/potato:init` | Set a project up: `.potato/`, confirm the gate, green baseline, CI step. |
| `/potato:promote` | Turn a mistake or correction into the highest layer that holds it. |
| `/potato:audit` | Rank what can move up: prose rules that could be checks, bad examples agents will copy, missing layers, code nobody needs. Changes nothing unless asked. |
| `/potato:review` | A reviewer subagent that did not write the change reads the diff for correctness. |
| `/potato:trim` | A read-only trimmer subagent lists what could be cut (unrequested features, single-use abstractions, reimplemented helpers, speculative options, avoidable dependencies) and the lines each saves. The agent applies the cuts and the gate confirms nothing broke. It may not propose cutting a check. |
| `/potato:tdd` | Test-first: name the seams, one failing test per slice, and what a good test is. |
| `/potato:summary` | Project summary. Publishes to [Notion](configuration.md#notion-summaries) through a connector if you opted in or ask for it. |
| `/potato:statusline` | Turn the status line on or off. |
| `/potato-band` | Hide or show the band above the prompt. |

Potato also has four subagents. `potato:reviewer`, `potato:trimmer` and `potato:adversary` have no edit tools and are told to use the shell only to read and to run existing checks. `potato:promoter` clears postponed corrections on a smaller model, and does edit.

## The command line tool

The docs write `potato <command>` for short. Nothing puts it on your PATH, so run it by path:

```
node "<plugin>/cli/potato.js" <command>
```

The agent is given the full path at session start and in every message that names a command. In your own terminal, `claude plugin list --json` prints `<plugin>` as `installPath`. It changes with each update.

| Command | |
|---|---|
| `status` | Mode, detected checks, gaps, ledger. |
| `doctor` | Run every gate check once, as the gate runs them. The gate reuses what was green while the tree stays unchanged. |
| `doctor --rules` | List useful rules your own linter has switched off, such as an empty catch, a bare `except`, `any` or unchecked errors. Reads ESLint, Ruff and golangci-lint config. |
| `doctor --tokens` | What Potato put into the model's context, and kept out of it, for the last five sessions. |
| `check [--all] [--base <ref>]` | Run potato rules on changed lines, all files, or since a ref. |
| `size [--base <ref>]` | Lines added in source and tests, new files, new dependencies. |
| `init` | Create `.potato/`: configuration, rules and the CI runner. Run it again after an update to refresh the runner. |
| `rule add`, `rule list` | Add or list pattern rules. |
| `ledger resolve\|add\|dismiss\|open\|list` | Record or list lessons and open corrections. |
| `debt add\|list\|pay` | Record, list or clear shortcuts. |
| `prose` | Lint CLAUDE.md, AGENTS.md and `.claude/rules`. Dead references, duplicated lines and files over budget fail. Lines that read as hard rules and could be checks are listed. |
| `summary [--publish] [--page <url>]` | Project summary as markdown. `--publish` appends it to Notion, but [needs a token that only hooks are given](configuration.md#notion-summaries). |
| `loop run [--goal "<goal>"] [--max-cost <dollars>]`, `loop stop`, `loop status` | Run, stop or show the loop. `loop run` is for you: the agent is refused it. |
| `help` | Every flag. |

The tool can only tighten. Rules are added by command and removed by a human editing `.potato/rules.json`, which is a protected file.
