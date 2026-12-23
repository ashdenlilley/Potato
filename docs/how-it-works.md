# How Potato works

In these pages `potato <command>` stands for `node "<plugin>/cli/potato.js" <command>`. [Commands](commands.md#the-command-line-tool) says where `<plugin>` is.

- [The pyramid](#the-pyramid)
- [Layer by layer](#layer-by-layer)
- [The gate](#the-gate)
- [The guard](#the-guard)
- [Modes](#modes)
- [The ratchet](#the-ratchet)
- [Debt](#debt)
- [What the agent reads](#what-the-agent-reads)
- [The status line and the band](#the-status-line-and-the-band)
- [Limits](#limits)

## The pyramid

```
        cost
         │   ┌───────────────────────────────────────┐
         │    \            codebase                  /   api design, architecture, refactoring
         │     \──────────────────────────────────  /
         │      \       static analysis           /     lints, types, compilers, tests, ci
         │       \──────────────────────────────/
         │        \       verification         /        formal, runtime
         │         \────────────────────────  /
         │          \        prose          /           rules, skills, AGENTS.md
         │           \────────────────────/
         ▼            \   human review   /
                       \───────────────/
```

The top is wide because that is where the effort belongs. A type or a lint rule is written once and then runs on every change. A line in AGENTS.md has to be read, understood and followed on every task, and is over-applied or missed. A human reading every diff is the most expensive check there is.

The rule the plugin automates: **when you correct your agent, turn the correction into a deterministic check instead of another line of instructions.**

## Layer by layer

| Layer | Where | What happens |
|---|---|---|
| Codebase | `SessionStart`, the `promote` and `audit` skills | The agent is told to make mistakes unwritable first (types, one paved path, deleting the bad example others would copy). It gets a compact map of where code lives and is asked to reuse before it writes. |
| Codebase | `PreToolUse` | Adding a dependency asks you first. See [the guard](#the-guard). |
| Static analysis | `PostToolUse` on every edit | Your linter runs on the edited file (ESLint or Biome, Ruff, `go vet`) along with the project's potato rules. A failure goes straight back to the agent. Silent when clean. A linter that cannot run or takes over 20 seconds is skipped, and the gate is the backstop. |
| Static analysis | `Stop` | [The gate](#the-gate). |
| Static analysis | `PreToolUse` | [The guard](#the-guard) asks about suppressions and skipped tests, or refuses them. |
| Verification | `Stop` | Any `verify` command you configure (end-to-end, smoke run, property tests) is part of the gate. |
| Prose | `SessionStart`, `PostToolUse` | One short injection instead of a rules file. Instruction files are linted like code: a dead file reference or a duplicated line comes back on edit. Growing CLAUDE.md or AGENTS.md gets a nudge to make the line a check instead. |
| Human review | `Stop`, `SessionEnd` | The end-of-task report, notes for you, one reviewer subagent on a large change, and opt-in [Notion summaries](configuration.md#notion-summaries). |
| Context | `PostToolUse` on Bash and PowerShell, `SubagentStart`, `PreCompact` | Long successful output is folded. Subagents are asked for compact reports. Across a compaction, the files changed, the last gate result and open corrections are handed to the summary and read back from disk afterwards. |

A hook that crashes exits cleanly and tells you that its checks did not run. It never wedges the session.

## The gate

When the agent stops, the gate looks at what changed in the session. If nothing changed, it does nothing. Otherwise:

1. It scans the lines added for the project's potato rules and for new suppressions.
2. It runs lint and types. Tests run once those are green, and `verify` commands once the tests are green.
3. If anything is red, the agent is sent back with the failures. Output is trimmed to the useful head and tail, with the full log on disk.

**What it runs.** By default a docs-only change runs nothing. The first gate of a session runs every check in full, and stays full until the suite has been green once. Later gates run the linter on changed files and the tests related to them. After five scoped green gates the next one is full. A check that `potato doctor` ran green on an unchanged tree is reused. Each of these is [a setting](configuration.md#cost-settings).

**When it gives up.** The agent gets five attempts per turn (`gate.maxAttempts`). Then the gate releases and tells you the work is not verified, what did not pass and the first problem. If the agent stops again without having changed anything, that is taken as "I cannot fix this from here" (a test that contradicts the spec, a decision that is yours) and the gate hands back at once. Either way the release is recorded as [debt](#debt). It does not re-run on a tree it has already verified. When the same failures come back after a change, the agent is told so once, with where to look.

**When a check cannot start.** If its command or this project's packages are not installed, the agent is told so and what to install, not to fix a failure. It still blocks and uses up attempts like any other check that did not pass.

**When files change while the checks run.** Green counts only for the files the checks started on. If something changed meanwhile, the gate judges the tree once more, re-running only the checks the change could affect. That settles formatters and new snapshots, and a file the checks write anew each time, such as a dated report, is recognised as theirs. If files are still changing after that, the gate says the work is not verified and runs again at the next stop.

**While background work is running.** If an agent, or a command that may change files, is still running in the background, the gate waits. It tells you nothing is checked yet, uses no attempt, and runs when the work ends and Claude's turn resumes. Commands that only read, and those that look like a server or a watcher (`npm run dev`, `--watch`), do not hold it up. One it does not recognise holds it up for ten minutes at most, an agent for an hour; the next stop after that runs the gate.

**When two sessions share a folder.** A session that changed nothing is not held up over files that another open session changed. It tells you which, and that it did not check them. "Changed nothing" means no edits and no command or MCP call that might have written a file; only commands known to just read, such as `ls`, `grep` and `git log`, do not count. A session that changed anything answers for the whole folder, because the checks run on all of it. Another session counts as open until it ends, or for four hours after its last activity if it crashed.

**What it asks for once green.**

- *The report.* After a turn that changed files, the final message must contain `Changed:`, `Verified:`, `Not verified:` and `Needs you:`. If it does not, the agent is asked for it, twice at most, and then you are told. Not in `advise` mode or inside a loop. `report.required: false` turns it off.
- *The reviewer.* A change of 400 lines or more is sent to the independent `potato:reviewer` subagent once per session. In `advise` mode it is only suggested to you. `review.suggestAtLines: 0` turns that off.

**What it tells you.** If no lint, type or test command is found, you are told when the session starts and again when the agent first stops after a change. Otherwise, one line with the checks, the time and the size of the change. `potato size` gives the agent the same size figures. Changed check config, deleted tests and new dependencies are called out; in `strict` mode they block unless your prompt asked for them. These are mentioned once and never block: assertions changed in existing tests, a new test with no assertion, source files deleted, debugger statements, and `.orig`, `.rej`, `.bak`, `.tmp` or `~` files left behind.

**Test-first** adds one more check here: a logic change needs a test change. Comments, type annotations and removed functions do not, nor does a fix that a test already failing covers. See [the loop and test-first](loop-and-test-first.md#test-first).

## The guard

The guard reads each edit and shell command before it runs. Commands run through the PowerShell tool are read by the same rules as Bash ones.

| The agent tries to | `gate` mode |
|---|---|
| Add `eslint-disable`, `@ts-ignore`, `# type: ignore`, `# noqa`, `#[allow(`, `.skip(`, `.only(` or similar | Asks you, showing the lines, [where you would see the question](#approving-a-suppression). Refused everywhere else. Each marker only counts in its own language, and moving a line that already had one is not adding one. |
| Skip the commit hooks (`--no-verify`, `HUSKY=0`, `core.hooksPath`) | Refused. |
| Start the unattended loop from its shell (`potato loop run`) | Refused, in `advise` mode too. Only you [start it](loop-and-test-first.md#the-loop). |
| Write, move or delete Potato's own state in `~/.claude/potato` (or `POTATO_STATE_DIR`), which holds the mode and the approvals | Refused, in `advise` mode too. Reading it is open, and so are Potato's own commands. |
| Set `POTATO_MODE`, `POTATO_STATE_DIR` or `disableAllHooks`, or disable or remove the Potato plugin, in a Claude Code settings file: `.claude/settings.json`, `.claude/settings.local.json` or `~/.claude/settings.json` | Asks you, naming the setting. Every other edit to those files passes. A shell command that writes one is asked about when it names one of these settings, or deletes or moves a file that has one. |
| Change an existing lint, type, test or CI config file, by an edit or by a shell command (a redirect, `tee`, `sed -i`, `cp`, `mv`, `rm`, an inline script) | Asks you. |
| Create or change `.potato/config.json`, by an edit or by a shell command | Asks you, because it can name commands that the hooks then run outside Claude Code's sandbox. `potato init` does not ask: it writes a fixed file with no commands in it. |
| Change, with an edit, a part of a shared file that the checks rely on: the lint, type and test scripts in `package.json` and the scripts they run, its ESLint or test runner settings, the Ruff, mypy, pyright, pytest or flake8 sections of `pyproject.toml` and `setup.cfg`, or `[lints]` in `Cargo.toml`. Scripts and `[tool.…]` sections named by your own `checks` count too | Asks you, naming the part. Dependencies, versions, other scripts and a check that was not there before pass. |
| Delete a test file | Asks you. |
| Add a dependency with an edit to `package.json`, `pyproject.toml`, `requirements*.txt` or `.in`, `Cargo.toml` or `go.mod`, or with an install command such as `npm install x`, `pip install x`, `cargo add x` or `go get x` | Asks you. Version bumps and plain installs pass. `guard.dependencies: "allow"` turns it off. |
| Write one of those manifests from the shell | Refused and sent to the edit tools, where what it adds can be read. |

## Modes

`/potato <mode>` switches the current session. Set the project default with `"mode"` in `.potato/config.json`.

| Mode | Edit checks | Stop gate | Weakening a check |
|---|---|---|---|
| `off` | none | none | allowed |
| `advise` | reported | reported to you only, never blocks | warned |
| `gate` (default) | block | blocks until green | suppressions, config edits, test deletions and new dependencies ask you |
| `strict` | block | blocks until green | all refused, nothing waits for approval. For unattended runs. |

Where a mode says "ask", an interactive session shows you a permission prompt. A headless run (`claude -p`, CI) has nobody to ask, so the call is refused and the agent reports what it needed.

**Your prompt is an approval.** If the prompt for the turn asks for the thing by name, nothing more is asked, in `gate` or `strict`. "Remove `export_v1` and its tests" allows the test files to be deleted. "Remove the `console.log` calls from the tests" does not: the tests, or that file by name, have to be what is removed. "Turn on bugbear in `ruff.toml`" allows that file to change. "Change the test script to vitest" allows that script to change, but naming only `package.json` or `pyproject.toml` does not. "Use python-dateutil" allows that dependency. It lasts for that turn. In Claude Code's settings the setting has to be named: "disable the Potato plugin", "set `disableAllHooks`". A file that is only mentioned ("`ruff.toml` is too strict, get CI green") is not approved, and neither is anything after a negation ("do not touch `ruff.toml`"). Only your own words count. Text you pasted (where Claude Code marks it as pasted), quoted with `>` or put in a code fence approves nothing, so a log that says "delete the tests" is not a yes. Claude Code can hand over a paste unmarked, for example in the first session after an install, and Potato cannot tell that from typing. Suppressions and skipped tests are never approved this way.

### Approving a suppression

When an edit would skip, focus or silence something, `gate` mode shows you the exact lines and asks. It asks only where the question is known to reach a person: a terminal session of Claude Code in the default, accept-edits or auto permission mode. In `strict` mode, the loop, `claude -p`, `bypassPermissions`, `dontAsk` and plan mode, and in the VS Code and desktop apps and SDK programs, the edit is refused as before. So is one that adds more than 12 such lines, one in a notebook, and one in a protected config file.

- **Your yes covers those lines in that file**, for that session. The Stop gate still refuses any other, and one written through the shell.
- **It is recorded as debt.** The entry in `.potato/debt/` has an `accepts` list naming the file, the kind and the lines. Commit it with the change: `potato check` and `.potato/check.js` accept those lines because of it, and print them.
- **CI cannot tell who wrote the entry.** The Stop gate refuses one that appeared in the session without your yes, but in a pull request the reviewer is the check. An entry counts only in the change that adds it.
- A `PermissionRequest` hook or a mod of your own that approves calls also approves this one.

## The ratchet

When your prompt reads as a correction ("no, don't use timers for that", "I already told you…", "always go through the client"), Potato logs it as `c-xxxxxx`. It tells the agent to apply it and then promote it: try the design, then a check, then a runtime proof, then prose. By default that is a suggestion, and nothing waits for it. With `ratchet.block: true`, in `strict` mode and in the loop, the agent cannot finish the turn until it records where the lesson landed:

```
potato rule add --id no-raw-fetch --pattern "\bfetch\(" --paths "src/**/*.ts" --except "src/lib/http/**" \
  --message "Call the typed client in src/lib/http instead of fetch: it adds auth, retries and error mapping." \
  --bad "await fetch(url)" --good "await http.get(url)"

potato ledger resolve c-4f2a91 --layer static --ref rule:no-raw-fetch \
  --lesson "HTTP goes through the typed client, never raw fetch"
```

- `potato rule add` is the quick way into the static layer for any language: a regex, the paths it applies to, and a message written for the next agent that trips it. `--bad` is required and `--good` is optional. The pattern is proven against a line it must catch before it is saved.
- A rule may run for 2 seconds over a change. One that needs longer, which nearly always means a repeat inside a repeat such as `(a+)+`, is stopped. The gate and the edit hook then tell you which rule and where, without blocking the agent; `potato check` and CI fail until the pattern is fixed. `potato rule add` refuses such a pattern to begin with.
- Rules gate **newly added lines only**. Existing violations are reported as a backlog (`potato check --all`), so a rule applies to new code at once and cleanup follows.
- The `--ref` has to exist: a file, a `file:line`, or `rule:<id>`. Recording a lesson as `prose` or `human` requires `--why-not`, the reason no check could hold it.
- Each lesson is one small JSON file in `.potato/ledger/`, so parallel agents on different branches do not conflict. It includes the first 300 characters of the correction.
- Detection is deliberately conservative. It never looks at the first prompt of a new session or at text you pasted or quoted, and the terms of a new task ("Add a login page. Don't use a library.") do not count. A false positive costs the agent one `potato ledger dismiss`.
- `ratchet.promote: "later"` postpones the work. See [cost settings](configuration.md#cost-settings).

The ledger gives you one number to watch: the share of lessons held by code or checks rather than by prose or people.

## Debt

A shortcut is a file in `.potato/debt/`, not a comment: `potato debt add --what "<shortcut>" --upgrade "<when it must be fixed>"`. When the gate releases red, that is recorded as debt automatically. `potato debt list` shows it and `potato debt pay <id>` removes an entry once it is fixed.

## What the agent reads

- **At session start**, and again after a resume or compaction: about 500 words. The pyramid, the order for finding the smallest complete change, the rules of the mode, test-first, the report, and the detected checks. Then the map: up to 24 lines of directories, file counts and main file types. `map.enabled: false` or `POTATO_MAP=0` turns the map off.
- **On a prompt**: nothing, unless it reads as a correction or says you want no tests.
- **On a failure**: what failed, and what to do about it.
- **Subagents** get a short version. All but Potato's own reviewer and trimmer are asked to report findings as `path:line`, the evidence, and what they did not check.
- **Folded output.** A successful command whose output exceeds `shrink.maxChars` (default 8000) reaches the model as its head and tail, with a marker naming the file that holds the rest. Failed commands are not folded. A few commands whose non-zero exit is not an error, such as `grep` and `diff`, are folded like any other.

`potato doctor --tokens` reports every character Potato itself put into context, and kept out of it.

## The status line and the band

`/potato:statusline` sets up the status line:

```
potato gate · ✓ green 2m · $4.12 · ctx 41% · potato +1.3k −12.0k folded tok · 1 correction open · 71% in checks · 2 debt
```

The cost and context figures are Claude Code's own. `potato +1.3k` is what Potato has put into the context this session, and `−12.0k folded` is what it kept out, at about four characters per token.

On a Claude Code that loads hooks modules (tested on 2.1.334) the same facts are drawn as a one-line band above the prompt. The gate, the failing check and open items come first; the cost, the other figures and buttons for the reviewer, the trim review and hiding it are drawn where the terminal is wide enough. `○ nothing checked` means the last stop ran no check, and none had passed before it. `/potato-band` hides or shows it.

## Limits

- **Guards match tool calls, not intent.** An agent can still write a suppression through a shell command, or change check config from a script file the guard cannot read. A new config file or section that takes precedence over another is not asked about. The gate scans the diff again for suppressions and reports changed config, including scripts and tool sections that differ from the commit the session started at, deleted tests and new dependencies (in `strict` it blocks on them), and the CI runner scans again. A determined agent with a shell is only fully contained by CI and branch protection. Keep a human approving merges.
- **An agent can still switch Potato off by a way the guard does not read.** It reads the paths and names in an edit or a command. It does not see a write to Potato's state or Claude Code's settings that is made by a script file, through a path held in a variable, in a project `.claude` folder renamed first, or by a program it does not know as a writer (`find -delete`, `dd`, an MCP tool). A shell command that rewrites a settings file without naming what it drops passes, and so do `claude plugin disable` and an edit to Potato's own installed code. The gate does not check for any of these. Nothing on your machine can hold an agent that has your shell; CI and branch protection can.
- **The gate is scoped after its first green.** The first gate of a session runs everything, which is what catches a suite that was already red. After that, a break in a module the change did not touch is caught by CI's full run, or by the gate's own full run after five scoped greens (`gate.fullEvery`). If you have no CI running the whole suite, set `gate.scope` to `"full"`.
- **"The same tree" means what git can see.** The gate does not re-run on a tree it has verified, and with `gate.reuse` it accepts what `potato doctor` ran green on that tree. Both compare tracked content and untracked files. A change to an ignored file (`.env`, generated code) between the run and the gate is invisible to them. CI's clean checkout covers that.
- **The notes are pattern matches.** "Assertions changed", "no assertion" and "left behind" are read from the diff by regular expressions. They miss custom assertion helpers and will sometimes point at a harmless edit, so they are said once to you and never to the agent.
- **PowerShell and the band have had little live use.** PowerShell commands are checked against recorded commands in `tests/powershell.test.js`, and the band against the engine with `claude plugin test`. Neither has been through the evals.
- **Green is not correct.** The gate proves the change passes your checks, not that your checks are the right ones. That is what the verification layer, the reviewer and the audit are for.
- **Correction detection is a heuristic.** It will miss some and flag some. A sentence scoped to the task in hand ("this time", "for now") is never taken as one. `/potato:promote` works on anything you point it at.
- **Folding hides text.** The marker says where the rest is, and tells the agent to search that file. If an agent needs the middle of a long output and does not look, it will miss it. Raise `shrink.maxChars` or turn it off if that matters.
- **The report is checked for its labels, not its truth.** The gate can see that `Verified:` is there, not that what follows is accurate. That is what you read.
- **It starts from your baseline.** If the checks are red before the agent begins, the gate holds the agent to fixing them. Run `potato doctor` first, or set `gate.preexisting` to `"report"`.
- **Edits made by subagents are checked as they happen, but the gate runs once**, when the main agent stops.
- **The gate follows Claude into another worktree** of the same repository, with the settings and checks found there, and measures from its arrival. A tree it left with ungated changes is still gated at the next stop. A shell command that reaches back into a tree already left is not noticed there. A subfolder, a submodule or another repository visited with `cd` does not move the gate, and work a subagent leaves in a worktree of its own is gated once it reaches a tree the session works in.
- **Work is attributed to a session by what it touched**: files it edited, files changed in the working tree, and commits made after it started. Commits that arrive by pull are left out, and so is your earlier uncommitted work until something changes those files again. If Potato was enabled partway through a session, it measures from that point and says so. Two sessions that both change files in one folder are each held to all of it; give each its own worktree to keep them apart.
- **Claude Code only.** The hook logic in `hooks/lib/` has little that is specific to it beyond the shapes of hook input and output.
