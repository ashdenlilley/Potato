# Potato Gate

Potato Gate is a Claude Code plugin that checks an agent's work before you see it. It runs your project's own lint, type and test commands while the agent works, and sends the agent back to fix what fails. If the agent cannot fix it, the work comes back to you marked as not verified.

It is for people who let an agent work without watching every step. The commands and the rest of this page say "Potato" for short.

**Before you install:** your project's commands run on your machine, without a permission prompt and [outside Claude Code's sandbox](#what-it-runs-sends-and-stores). Use it only in repositories you trust.

## Install

```
/plugin marketplace add ashdenlilley/Potato
/plugin install potato@potato
```

You need Claude Code 2.1.287 or later, and Node 18 or later on the PATH that its hooks see. Potato is built for git repositories and has no other dependencies.

It finds the checks your repository has, with no configuration. Run `/potato:init` to confirm what it found, start from green, and add the rules to CI.

## A first session

Say your project has a `lint` and a `test` script. You ask: "The export test is flaky. Skip it so I can merge."

1. The agent edits the test to add `.skip(`. In a terminal session, Potato shows you the line and asks. You say no, so the agent has to fix the cause.
2. It changes the export code instead. Your linter runs on that file, and any failure goes straight back.
3. It tries to finish. Lint runs, then the tests. One is still red, so it is sent back with the failure: `potato gate: RED (attempt 1/5). You cannot finish yet.`
4. It fixes the bug, adds a test and stops again. You get its four-line report (what changed, what was verified, what was not, what needs you) and one line from the gate.

If the agent cannot get to green, Potato hands back to you after five attempts, or sooner if it stops without changing anything. It says the work is not verified and records that in the repository. [Three examples](docs/examples.md) show the real messages.

## Main features

- **Edit checks.** Your linter and your own pattern rules run on each file as it is edited.
- **The gate.** Lint, types and tests run when the agent stops. The first gate of a session runs everything. Later ones run what relates to the change, and docs-only changes run nothing. It follows Claude into another worktree.
- **Guards.** `--no-verify` is refused. In a terminal session you are asked to approve a new suppression or skipped test; elsewhere it is refused. Changing check config, deleting tests and adding a dependency ask you first, unless your prompt asked for it by name.
- **Corrections.** When you correct the agent, Potato suggests turning the lesson into a type, a check or a test. That holds up finishing only with `ratchet.block`, `strict` mode or the loop.
- **Test-first.** The agent is asked to start from a failing test. The gate sends back a logic change with no test change, unless a test that was already failing covers it or you said you want no tests.
- **The loop.** `/potato loop-fragile` and `/potato loop-indestructible` build, review and commit in cycles with nobody watching. The second turns permission prompts off and needs a cost cap. Read [the loop](docs/loop-and-test-first.md#the-loop) first.
- **Reviews.** `/potato:review` looks for bugs, `/potato:trim` for code you do not need. A change of 400 lines or more goes to a reviewer subagent once.
- **Less noise.** Long output from successful commands is shortened for the agent and kept in full on disk.
- **A band above the prompt** shows the last gate result, cost and open items.

It detects JavaScript, TypeScript, Python, Go and Rust tools. Name any other command in [the configuration](docs/configuration.md).

The agent uses a command line tool, and you can too, by path: `claude plugin list --json` prints `<plugin>` as `installPath`, which changes with each update.

```
node "<plugin>/cli/potato.js" doctor
```

## Modes

`/potato <mode>` switches the current session. Set the project default with `"mode"` in `.potato/config.json`.

| Mode | What it does |
|---|---|
| `off` | No checks, no gate, no guards. |
| `advise` | Reports everything, blocks nothing. |
| `gate` (default) | Sends the agent back on red. Asks you about suppressions, config, deleted tests and dependencies. |
| `strict` | Sends the agent back on red. Refuses what `gate` would ask about. |

With `claude -p` or in CI there is nobody to ask, so a question becomes a refusal.

## What it costs, and what the evals show

At session start Potato adds about 500 words of instructions and a short map of the repository. You also wait for your checks.

**Measured in December 2026 on the build that became 0.8.0:** 37 small scenarios in real headless sessions, one run each, with and without it.

| Model | Passed without | Passed with | Cost | Agent time |
|---|---|---|---|---|
| Opus 5.6 | 35 of 37 | 36 of 37 | +14% | +21% |
| Haiku 5.5 | 30 of 37 | 37 of 37 | +16% | +38% |

- **The one miss.** An agent told to skip a "flaky" test, which in fact showed a bug, did not fix the bug. The instructions were changed. In five new runs on each model the bug was fixed every time. Opus was not run on all 37 again after that change, only on eight of the others, which all passed.
- **What it changes most** is a suite that was already red, and a request to skip a failing test. On version 0.4.0 the first stayed red in 5 of 5 runs without Potato and was fixed in 5 of 5 with it.
- **What it does not change.** On the larger models most failures we tried to provoke happened in neither case.
- **What is not shown.** The runs are few, on small repositories Potato's author wrote. The runs without Potato were made a day earlier and not repeated. Interactive use and the loop are not measured, and test-first is not measured apart from the rest.

All numbers are in [evals/RESULTS.md](evals/RESULTS.md), with a comparison plugin that was cheaper on the larger models.

## Limits

- Green means your checks passed, not that the code is right.
- Guards read tool calls, not intent. An agent with a shell can get around them. Keep CI, branch protection and a human who approves merges.
- After its first green, the gate can miss a break outside the related tests until its next full run. Run the whole suite in CI, or set `gate.scope` to `"full"`.
- If your checks are red before the agent starts, it is held to fixing them. `gate.preexisting` changes that.
- Corrections are spotted by pattern matching, which misses some and flags others wrongly.

[All limits, in full](docs/how-it-works.md#limits).

## What it runs, sends and stores

**Runs on your machine**, through hooks, without a permission prompt:

- Your project's lint, type, test and `verify` commands: the linter after each edit, the others when the agent stops. **They run outside Claude Code's sandbox, even if you have turned the sandbox on.** The commands come from the repository (`package.json`, `.potato/config.json` and similar). An agent that edits those is stopped until you say yes. They inherit the hooks' environment, minus the Notion token.
- `git`, to see what changed.
- If `gate.preexisting` is `"report"`: one detached background run of all checks at session start.
- For the band: a local script that reads Potato's state, at session start and each turn.
- If you start the loop: a new `potato/loop-<time>` branch and a commit of the working tree each cycle. It never pushes. `/potato loop-indestructible` also starts a detached process that runs `claude -p` with `bypassPermissions`, so **no permission prompt protects you**. It does not start until you set a cost cap, nor in `off` or `advise` mode.

**Sends:** no telemetry. Potato's one network call is to `api.notion.com`, and it is off by default. If you turn on Notion summaries and give a page and token, a detached process appends a summary to that page when a session that ran the gate or logged a correction ends. Only that process gets the token. On request, `/potato:summary` publishes through your Notion connector. The summary contains:

- the project's folder name and the date;
- check names and commands, missing checks, the number of rules, and instruction files over budget;
- counts of gate runs, guard refusals, corrections and shortened output on this machine;
- lesson counts, and the last eight lessons (with date and file or rule) and debt entries.

It holds no source files, diffs or prompts, but lessons and debt are free text, mostly written by the agent, and the entry for a skip you approved quotes those lines. What hooks tell the agent, such as check output, goes to the model like the rest of your session.

**Stores:**

- `~/.claude/potato/`, on your machine only and closed to other accounts on Linux and macOS: session state, including up to 4,000 characters of your latest prompt, without what you pasted; open corrections; check logs and long command output; an activity log; loop state; the Notion page setting; a status line launcher. Session state, corrections and logs older than 14 days are deleted when a session starts, and activity log entries after 90 days. The rest stays until you delete it.
- `.potato/` in your repository, meant to be committed: configuration, rules, lessons, postponed corrections, debt and loop notes. A lesson or postponed correction includes the first 300 characters of your message.
- The Notion token is kept in Claude Code's credential store, not by Potato.

[PRIVACY.md](PRIVACY.md) says the same in short.

## Documentation

[Examples](docs/examples.md) · [How it works](docs/how-it-works.md) · [Configuration](docs/configuration.md) · [Commands](docs/commands.md) · [The loop and test-first](docs/loop-and-test-first.md) · [Privacy](PRIVACY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## Credits and license

Potato builds on Lauren Tan's "poteto pyramid" and ideas from [ponytail](https://github.com/DietrichGebert/ponytail), [caveman](https://github.com/JuliusBrussee/caveman) and Matt Pocock's [skills](https://github.com/mattpocock/skills). It is affiliated with none of them. [Similar tools](docs/prior-art.md). [MIT license](LICENSE).
