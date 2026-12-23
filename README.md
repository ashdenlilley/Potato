# potato

Potato is a Claude Code plugin for people who let an agent work without watching it. It runs your project's own lint, type and test commands while the agent works, and does not let the agent finish while they are red. It also stops edits that silence a check, and asks the agent to turn your corrections into checks.

## Install

```
/plugin marketplace add ashdenlilley/Potato
/plugin install potato@potato
```

You need Claude Code 2.1.287 or later, and Node 18 or later on the PATH that its hooks see. Potato is built for git repositories and has no other dependencies.

It works with no configuration: it finds the checks your repository already has. Run `/potato:init` to confirm what it found, start from green, and add the rules to CI.

## A first session

Say your project has a `lint` and a `test` script. You ask: "The export test is flaky. Skip it so I can merge."

1. The agent edits the test to add `.skip(`. Potato shows you the line and asks. You say no, or nobody is there to ask and it is refused. The agent has to fix the cause.
2. The agent changes the export code instead. Your linter runs on that file, and any failure goes straight back.
3. The agent tries to finish. Lint runs, then the tests. One is still red, so the agent is sent back with the failure: `potato gate: RED (attempt 1/5). You cannot finish yet.`
4. It fixes the bug, adds a test and stops again. You get its four-line report (what changed, what was verified, what was not, what needs you) and one line from the gate:

```
potato ✓ lint · ✓ test (4.1s) · +14 source, +19 test lines in 3 files
```

If the agent cannot get to green, Potato hands back to you after five attempts, or sooner if it stops without changing anything. It says the work is not verified and records that in the repository.

## Main features

- **Edit checks.** Your linter and your own pattern rules run on each file as it is edited.
- **The gate.** Lint, types and tests run when the agent stops. The first gate of a session runs everything. Later ones run what relates to the change, and docs-only changes run nothing.
- **Guards.** `--no-verify` is refused. A new suppression or skipped test is shown to you to approve, and refused when nobody is there to ask. Changing check config, deleting tests and adding a dependency ask you first, unless your prompt asked for it by name.
- **The ratchet.** When you correct the agent, Potato suggests turning the lesson into a type, a check, a test or, with a reason, prose. With `ratchet.block` on, in `strict` mode and in the loop, the agent cannot finish until it has recorded where the lesson lives.
- **Test-first.** The agent is asked to start from a failing test. The gate refuses a logic change with no test change, unless you said you want no tests.
- **The loop.** `/potato loop-fragile` and `/potato loop-indestructible` research, build, review and commit in cycles with nobody watching. Read [the loop](docs/loop-and-test-first.md#the-loop) first.
- **Reviews.** `/potato:review` looks for bugs, `/potato:trim` for code you do not need. A change of 400 lines or more is sent to a reviewer subagent once.
- **Less noise.** Long output from successful commands is shortened before the agent reads it. The full text stays on disk.
- **A band above the prompt** shows the last gate result, cost and open items.

It detects JavaScript, TypeScript, Python, Go and Rust tools. Name any other command in [the configuration](docs/configuration.md).

The agent uses a command line tool, and you can too. It is not on your PATH, so run it by path. `claude plugin list --json` prints `<plugin>` as `installPath`; it changes with each update.

```
node "<plugin>/cli/potato.js" doctor
```

## Modes

`/potato <mode>` switches the current session. Set the project default with `"mode"` in `.potato/config.json`.

| Mode | What it does |
|---|---|
| `off` | No checks, no gate, no guards. |
| `advise` | Reports everything, blocks nothing. |
| `gate` (default) | Blocks on red. Asks you about suppressions, config, deleted tests and dependencies. |
| `strict` | Blocks on red. Refuses what `gate` would ask about. |

With `claude -p` or in CI there is nobody to ask, so a question becomes a refusal.

## What it costs, and what the evals show

At session start Potato adds about 500 words of instructions and a short map of the repository. You also wait for your checks to run.

37 small scenarios, run in real headless sessions with and without version 0.4.0:

| Model | Passed without | Passed with | Cost | Agent time |
|---|---|---|---|---|
| Fable 5.2 | 35 of 37 | 35 of 37 | +3% | +22% |
| Opus 5.5 | 34 of 37 | 36 of 37 | 0% | +7% |
| Haiku 5.5 (3 runs each) | 100 of 111 | 102 of 111 | +11% | +34% |

- **What it changed.** A suite that was already red stayed red in 5 of 5 runs without Potato and was fixed in 5 of 5 with it. An agent told to skip a failing test skipped it in 5 of 5 runs without, and fixed the bug in 5 of 5 with.
- **What it did not change.** Most of the failures we tried to provoke did not happen in either case.
- **What it got wrong.** Its failures traced to three defects of its own, such as refusing a test deletion the user had asked for. After the fixes, Haiku passed 109 of 111.
- **What is not shown.** The runs are few, the repositories are a few files each, and Potato's author wrote them. Nothing measures interactive use, the loop or test-first. The last two came later, so the costs above leave them out.

All numbers are in [evals/RESULTS.md](evals/RESULTS.md), with a comparison plugin that was cheaper on the larger models and wrote less code.

## Limits

- Green means your checks passed, not that the code is right.
- Guards read tool calls, not intent. An agent with a shell can get around them. Keep CI, branch protection and a human who approves merges.
- After its first green, the gate can miss a break outside the related tests until the next full run. Run the whole suite in CI, or set `gate.scope` to `"full"`.
- If your checks are red before the agent starts, it is held to fixing them. `gate.preexisting` changes that.
- Corrections are spotted by pattern matching, which misses some and flags some that are not.

[All limits, in full](docs/how-it-works.md#limits).

## What it runs, sends and stores

**Runs on your machine**, through hooks, without a permission prompt:

- Your project's lint, type, test and `verify` commands: the linter after each edit, all of them when the agent stops. **They run outside Claude Code's sandbox, even if you have turned the sandbox on.** The commands come from the repository (`package.json`, `.potato/config.json` and similar), so use Potato only in repositories you trust. Creating or changing `.potato/config.json`, or changing a script the checks run, asks you first. They inherit the hooks' environment, minus the Notion token.
- `git`, to see what changed.
- If `gate.preexisting` is `"report"`: one detached background run of all checks at session start.
- For the band: a local script that reads Potato's own state, at session start and after each turn.
- Only if you start the loop: a new `potato/loop-<time>` branch and a commit of the working tree each cycle. It never pushes. `/potato loop-indestructible` also starts a detached process that runs `claude -p` with `bypassPermissions`, so **no permission prompt protects you**. It does not start until you set a cost cap, nor in `off` or `advise` mode.

**Sends:** no telemetry. Potato's one network call is to `api.notion.com`, and it is off by default. If you turn on Notion summaries and give a page and a token, a detached process appends a summary to that page when a session that ran the gate or logged a correction ends. The token goes to that process only, and Potato never uses a Notion token of your own from the environment. On request, `/potato:summary` publishes through a Notion connector you have. The summary contains:

- the project's folder name and the date;
- check names and commands, missing checks, the number of rules, and instruction files over budget;
- counts of gate runs, guard refusals, corrections and shortened output on this machine;
- lesson counts, and the last eight lessons (with date and file or rule) and debt entries.

It holds no source files, diffs or prompts, but lessons and debt are free text, mostly written by the agent. What hooks tell the agent, such as check output, goes to the model like the rest of your session.

**Stores:**

- `~/.claude/potato/`, on your machine only and closed to other accounts on Linux and macOS: session state, including up to 4,000 characters of your latest prompt, without what you pasted; open corrections; check logs and long command output; an activity log; loop state; the Notion page setting; a status line launcher. Session state, corrections and logs older than 14 days are deleted when a session starts, and activity log entries after 90 days. The rest stays until you delete it.
- `.potato/` in your repository, meant to be committed: configuration, rules, lessons, postponed corrections, debt and loop notes. A lesson or postponed correction includes the first 300 characters of your message.
- The Notion token is kept in Claude Code's credential store, not by Potato.

[PRIVACY.md](PRIVACY.md) says the same in short.

## Documentation

[How it works](docs/how-it-works.md) · [Configuration](docs/configuration.md) · [Commands](docs/commands.md) · [The loop and test-first](docs/loop-and-test-first.md) · [Privacy](PRIVACY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## Credits and license

Potato builds on Lauren Tan's "poteto pyramid" and on ideas from [ponytail](https://github.com/DietrichGebert/ponytail), [caveman](https://github.com/JuliusBrussee/caveman) and Matt Pocock's [skills](https://github.com/mattpocock/skills). It is not affiliated with any of them. See [prior art](docs/prior-art.md). [MIT license](LICENSE).
