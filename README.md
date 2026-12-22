# potato

A Claude Code hook plugin that lets agents run on their own by giving them feedback loops they cannot talk their way past. Every edit is checked, the agent cannot finish while the project's lint, types or tests are red, checks cannot be weakened to get green, and every human correction is pushed up the pyramid into something that enforces itself.

It is built on Lauren Tan's "poteto pyramid" for trusting agents. Its plugin shape and several features are adapted from [ponytail](https://github.com/DietrichGebert/ponytail), and its handling of context from [caveman](https://github.com/JuliusBrussee/caveman); [what was taken from each](#adapted-from-ponytail-and-caveman) is listed below.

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

The top is wide because that is where the effort belongs. A type or a lint rule is written once and then runs on every change for nothing. A line in AGENTS.md has to be read, understood and followed on every task, and is over-applied or missed. A human reading every diff is the most expensive check there is and the one that stops you going from five agents to fifty.

The rule the plugin automates: **when you correct your agent, turn the correction into a deterministic check instead of another line of instructions.**

## Install

```
/plugin marketplace add ashdenlilley/Potato
/plugin install potato@potato
```

Needs Node 18 or later on the PATH that Claude Code's hooks see. No dependencies, nothing to build. To try it from a checkout: `claude --plugin-dir ./Potato`.

It works with no configuration: it finds the lint, type and test commands your repository already has. Run `/potato:init` to confirm what it found, get the baseline green, and wire the rules into CI.

## What it does, layer by layer

| Layer | Hook | What happens |
|---|---|---|
| Codebase | `SessionStart`, the `promote` and `audit` skills | The agent is told to make mistakes unwritable first (types, one paved path, deleting the bad example others would copy), gets a compact map of where code lives, and is asked to reuse before it writes. The ledger shows how many lessons ended up here. |
| Codebase | `PreToolUse` | Adding a dependency (a manifest edit or an install command) asks you first. A manifest written from the shell is refused and sent to the edit tools, where what it adds can be read. |
| Static analysis | `PostToolUse` on every edit | Your linter runs on the edited file (ESLint or Biome, Ruff, `go vet`) along with the project's potato rules. A failure goes straight back to the agent with the fix in the message. Silent when clean. `potato doctor --rules` lists useful rules your linter has switched off (an empty catch, a bare `except`, `any`, unchecked errors), so the linter holds them instead of prose. |
| Static analysis | `Stop` | The gate. Lint and types run; tests run once those are green; verification runs once tests are green. By default it skips docs-only changes, runs everything in full on the first gate of a session, and scopes later gates to changed files and their related tests. Red means the agent keeps working. Output is trimmed to the useful head and tail, with the full log on disk. A check that `potato doctor` already ran green on a tree unchanged since is reused instead of run again, and after five scoped green gates the next gate is full. When the same failures come back after a change, the agent is told so once, with where to look. |
| Static analysis | `PreToolUse` | The guard. New `eslint-disable`, `@ts-ignore`, `# type: ignore`, `# noqa`, `#[allow(`, `.skip(` and friends are refused with "fix the root cause". Each marker only counts in its own language, and moving a line that already had one is not adding one. Edits to lint, type, test and CI config ask you first, and so does deleting a test file; a shell command that writes one of those config files (a redirect, `tee`, `sed -i`, `cp`, `mv`, `rm`, an inline script) gets the same answer. `--no-verify` is refused. Commands run through the PowerShell tool are read by the same rules as Bash ones. |
| Verification | `Stop` | Any `verify` command you configure (end-to-end, smoke run, property tests) is part of the gate. |
| Prose | `SessionStart`, `PostToolUse` | One short injection (about 400 words) instead of a rules file. Instruction files are linted like code: a dead file reference or a duplicated line comes back on edit. Growing CLAUDE.md or AGENTS.md gets a nudge to make the line a check instead. A line budget (default 200) is reported when exceeded. |
| Human review | `Stop`, `SessionEnd` | The agent must close with a four-line report (changed, verified, not verified, needs you). One line from the gate when it is green. Anything that needs your eye (changed check config, deleted tests, new dependencies) is called out. A large diff is sent to an independent reviewer subagent once. Opt-in project summaries to Notion. Things worth a glance are mentioned to you once and never block: assertions changed in existing tests, a new test with no assertion, source files deleted, debugger statements and `.orig` or `.bak` files left behind. |
| Context | `PostToolUse` on Bash and PowerShell, `SubagentStart`, `PreCompact` | Long output from a command that succeeded is folded to its head and tail before the model reads it, with the full text on disk. Subagents are asked for compact reports. Across a compaction, the files changed, the last gate result and open corrections are handed to the summary and read back from disk afterwards. `potato doctor --tokens` reports every character potato itself put into context, and kept out of it. |

### The ratchet

When your prompt reads as a correction ("no, don't use timers for that", "I already told you…", "always go through the client"), `UserPromptSubmit` logs it as `c-xxxxxx` and tells the agent to apply it and then promote it: try the design, then a check, then a runtime proof, then prose. The agent cannot finish the turn until it records where the lesson landed:

(`potato` stands for `node "<plugin>/cli/potato.js"` here and below; see [Commands](#commands).)

```
potato rule add --id no-raw-fetch --pattern "\bfetch\(" --paths "src/**/*.ts" --except "src/lib/http/**" \
  --message "Call the typed client in src/lib/http instead of fetch: it adds auth, retries and error mapping." \
  --bad "await fetch(url)" --good "await http.get(url)"

potato ledger resolve c-4f2a91 --layer static --ref rule:no-raw-fetch \
  --lesson "HTTP goes through the typed client, never raw fetch"
```

- `potato rule add` is the quick way into the static layer for any language: a regex, the paths it applies to, and a message written for the next agent that trips it. `--bad` is required and `--good` is optional: the pattern is proven against a line it must catch before it is saved.
- Rules gate **newly added lines only**. Existing violations are reported as a backlog (`potato check --all`), so a rule stops the bleeding the moment it lands and cleanup follows.
- The `--ref` has to exist: a file, a `file:line`, or `rule:<id>`. Recording a lesson as `prose` or `human` requires `--why-not`, the reason no check could hold it.
- Each lesson is one small JSON file in `.potato/ledger/`, so parallel agents on different branches never conflict.
- Detection is deliberately conservative, never looks at the first prompt of a session, and a false positive costs the agent one `potato ledger dismiss`.

The ledger gives you one number to watch: the share of lessons held by code or checks rather than by prose or people.

## Adapted from ponytail and caveman

Both projects are mostly prose rulesets. Potato takes the ideas that serve trust and turns each into something a hook can enforce where that is possible.

From ponytail:

- **The ladder to the smallest complete change.** Before writing, the agent takes the first that fully works: skip what was not asked for, reuse what the codebase has, then the standard library, then an installed dependency, and only then the least new code, with no options or abstractions nobody asked for. It is followed by the clause that keeps it honest: complete still means validated input, handled errors and a focused test. Plus the part that can be enforced: a new dependency (an edit to `package.json`, `pyproject.toml`, `requirements*.txt`, `Cargo.toml` or `go.mod` that adds a name, or an `npm install x` / `pip install x` / `cargo add x` / `go get x`) asks you first, is refused in strict mode, and is reported at the gate if it arrived another way. Version bumps and plain installs pass. `guard.dependencies: "allow"` turns it off.
- **The codebase map.** Session start includes up to 24 lines of where code lives (directories, file counts, dominant file types) so the agent extends what exists. `map.enabled: false` or `POTATO_MAP=0` turns it off.
- **The debt ledger.** Ponytail marks shortcuts with a `shortcut:` comment. Here comments are not where knowledge lives, so a shortcut is a file in `.potato/debt/`: `potato debt add --what "<shortcut>" --upgrade "<when it must be fixed>"`. When the gate releases red after its attempts, that is recorded as debt automatically. `potato debt list`, `potato debt pay <id>`.
- **The status line, and the band.** `/potato:statusline` sets up the status line: `potato gate · ✓ green 2m · $4.12 · ctx 41% · potato +1.3k −12.0k folded tok · 1 correction open · 71% in checks · 2 debt`. The cost and context figures are Claude Code's own; `potato +1.3k` is what potato has put into the context this session and `−12.0k folded` what it kept out. On a Claude Code that loads hooks modules (tested on 2.1.334) the same facts are drawn as a band above the prompt, with buttons for the reviewer and the trim review; `/potato-band` hides or shows it. Ponytail's band measures reuse; this one shows the state of trust and what it costs.
- **Its over-engineering review and audit.** `/potato:trim` sends the current change to a read-only `trimmer` subagent that lists what could be cut (unrequested features, single-use abstractions, reimplemented helpers, speculative options, avoidable dependencies) and how many lines each saves; the agent applies the cuts and the gate confirms nothing broke. `/potato:audit` has the same pass for the whole repository. Both are opt-in, separate from the correctness reviewer, and may not propose cutting a check.
- **Size as evidence.** The gate's line to you ends with what was written: `potato ✓ lint · ✓ test (4.1s) · +14 source, +19 test lines in 3 files`. `potato size` gives the agent the same numbers.
- **Ending with what was not checked** became the enforced report below.

From caveman:

- **Folding noisy output.** Any successful command whose output exceeds `shrink.maxChars` (default 8000) reaches the model as its head and tail, with a marker naming the file that holds the rest. Failed commands are never folded, so no error is ever hidden. Caveman does this with a proxy and a small model; here it is one deterministic hook.
- **The enforced report.** After a turn that changed files, the final message must contain `Changed:`, `Verified:`, `Not verified:` and `Needs you:`. If it does not, the agent is asked for it (twice at most, then you are told). `report.required: false` turns it off.
- **The prose linter.** Instead of compressing CLAUDE.md with a model, `potato prose` checks it: file references that no longer exist, duplicated lines, files over budget (these fail), and lines that read as hard rules and could be checks (these are listed). Dead references and duplicates also come back the moment an instruction file is edited.
- **Terse subagent reports.** Every subagent is asked to report findings as `path:line`, the evidence, and what it did not check, with no narrative.

Not taken: caveman's clipped voice. Its own current benchmark puts it about 3% ahead of a plain "answer concisely" on recent models, for roughly 1,160 extra input tokens of rules. Potato spends one line on it instead: answer first, no preamble or recap, full sentences. Also not taken: ponytail's adapters for other agents.

## Modes

`/potato <mode>` switches the current session. Set the project default with `"mode"` in `.potato/config.json`.

| Mode | Edit checks | Stop gate | Weakening a check |
|---|---|---|---|
| `off` | none | none | allowed |
| `advise` | reported | reported, never blocks | warned |
| `gate` (default) | block | blocks until green | suppressions refused; config edits and new dependencies ask you |
| `strict` | block | blocks until green | all refused, nothing waits for approval. For unattended runs. |

Where a mode says "ask", an interactive session shows you a permission prompt. A headless run (`claude -p`, CI) has nobody to ask, so the call is refused and the agent reports what it needed.

**Your prompt is an approval.** If the prompt for the turn asks for the thing by name, nothing more is asked, in `gate` or `strict`: "remove `export_v1` and its tests" allows the test files to be deleted, "turn on bugbear in `ruff.toml`" allows that file to change, "use python-dateutil" allows that dependency. It lasts for that turn. A file that is only mentioned ("`ruff.toml` is too strict, get CI green") is not approved, and neither is anything after a negation ("do not touch `ruff.toml`"). Suppressions and skipped tests are never approved this way; those are refused unless `guard.allow` permits them.

The gate gives the agent five attempts per turn (`gate.maxAttempts`), then releases and tells you plainly that the work is not verified. If the agent stops again without having changed anything, that is taken as "I cannot fix this from here" (a test that contradicts the spec, a decision that is yours) and the gate hands back at once. Either way the release is recorded as debt. It never loops forever, and it does not re-run on a tree it has already verified.

## The loop

`/potato loop-fragile [goal]` and `/potato loop-indestructible [goal]` put the agent in a cycle that runs until something stops it, with no human in between:

0. **Seams.** Only with [test-first](#test-first) on, which is the default. Before any research the agent names the seams the goal will be tested at; with no goal, it maps the seams the repository is already tested at (`0-seams.md`).
1. **Research.** With a goal, the next step toward it; without one, the most valuable change the agent can find in the repository. Written to `.potato/loop/<cycle>/1-research.md`.
2. **Challenge.** The read-only `potato:adversary` subagent tries to refute the research against the code. What survives goes in `2-challenge.md`.
3. **Build.** The surviving plan is implemented, and the gate holds it until it is green (`3-build.md`).
4. **Audit.** The `potato:reviewer` subagent reads the cycle's diff and the agent fixes every blocker it reports (`4-audit.md`). The cycle is then committed and the next one starts.

The Stop hook enforces each phase, not the prose. The agent is not let go until the phase's note exists, and the challenge and audit do not count unless their subagent ran in that phase (read from the transcript). The loop starts on a new `potato/loop-<time>` branch and commits the whole working tree once per cycle, so it refuses to start on a tree with uncommitted changes; do not edit that checkout while it runs. It never pushes. The end-of-task report and the large-change review are switched off inside a loop, because the audit phase does that job.

| | fragile | indestructible |
|---|---|---|
| Runs in | the session you typed it in | a detached driver (`potato loop run`) that starts a fresh `claude -p` for each cycle |
| Context | grows; relies on compaction | clean every cycle |
| Permissions | the session's own | `--permission-mode bypassPermissions` |
| A crash | ends the loop with the session | the next session resumes the same phase; five sessions in a row with no progress end it. One driver per loop: a second `potato loop run` is refused while the first is alive |
| Cost cap | not measured | `loop.maxCost`, summed from each session's own figure |

It stops when you type `/potato loop off` (or run `potato loop stop` from any shell), when research writes `NOTHING WORTH DOING`, at `loop.maxCycles`, at `loop.maxCost`, after `loop.maxRedCycles` cycles in a row that ended with the gate red (default 2; each is committed as it was, marked `(gate red)`, and the next cycle is told to fix it first; in `advise` mode red never blocks but still counts here), when a phase is still not done after three reminders, or after three cycles in a row in which nothing survived the challenge. If the challenge writes `NOTHING SURVIVES`, the next cycle researches again and is pointed at what was refuted. `/potato loop` or `potato loop status` says where it is; the driver logs to `loop.log` in potato's state directory.

The loop keeps the session's mode. With bypassPermissions nothing waits on a prompt. In `gate` mode, potato's own questions (check config, deleted tests, new dependencies) are refused in a headless session and asked in an interactive one, so a fragile loop in `gate` mode can stop to ask you. Use `strict` if that matters. Only start it on a repository you trust an unattended agent with.

## Test-first

On by default; `"tdd": { "enabled": false }` turns all of it off.

- **Every prompt** in an ordinary session carries a short reminder (about 130 tokens) before the agent explores: name the seams it will test at and carry on, with one failing test and one minimal change per slice. A seam is a public boundary where behaviour shows without reaching inside. The agent does not wait for you; set `"tdd": { "confirm": true }` to have it get your yes to the seams first.
- **The Stop gate** refuses a change to logic (a JavaScript, TypeScript, Python, Go or Rust file that is not a test) that comes with no change to a test file since the gate was last green. The only other way through is `potato debt add --what "no test: <why>" --upgrade "<when it needs one>"`, which covers that change and not the next. In `advise` mode it is reported, not refused. A plain rename or a pure refactor trips it too, and takes the debt entry.
- **In the loop** nobody is there to agree seams, so the seams phase writes them down, the research has to name one, and the `potato:adversary` subagent confirms or rejects each in the challenge. The build phase is not done until its note has a `Red:` line naming the failure seen before the fix.
- **The `potato:tdd` skill** holds what no hook can check: what a good test is, and the tests not worth keeping.

The gate cannot see the order things were written in. It holds "a logic change has a test change", not "the test came first".

## Commands

Skills (in Claude Code):

| | |
|---|---|
| `/potato [mode]` | Show status or switch mode. |
| `/potato loop-fragile [goal]`, `/potato loop-indestructible [goal]`, `/potato loop [off]` | Start, stop or show the research-challenge-build-audit loop. |
| `/potato:init` | Set a project up: `.potato/`, confirm the gate, green baseline, CI step. |
| `/potato:promote` | Turn a mistake or correction into the highest layer that holds it. |
| `/potato:audit` | Rank what can move up: prose rules that could be checks, bad examples agents will copy, missing layers. |
| `/potato:review` | Independent read of the diff for correctness by a reviewer subagent that did not write it. |
| `/potato:trim` | Independent read of the diff for code that need not exist, then cut it with the gate as the safety net. |
| `/potato:tdd` | Test-first: name the seams, one failing test per slice, and what a good test is. |
| `/potato:summary` | Project summary; publishes to Notion if you opted in. |
| `/potato:statusline` | Turn the status line badge on or off. |
| `/potato-band` | Hide or show the band above the prompt. |

CLI, written `potato <command>` in this file. It is run by path, `node "<plugin>/cli/potato.js" <command>`, because a plugin that puts a command on PATH cannot be published to claude.ai. The agent is given the full path at session start and in every message that names a command. In your own terminal, `claude plugin list --json` prints `<plugin>` as `installPath`; it changes with each update. Commands (`help` for flags): `status`, `doctor [--rules|--tokens]`, `check`, `size`, `init`, `rule add|list`, `ledger resolve|add|dismiss|open|list`, `debt add|list|pay`, `prose`, `summary`, `loop run|stop|status`.

The CLI can only tighten. Rules are added by command and removed by a human editing `.potato/rules.json`, which is a protected file.

## Configuration

`.potato/config.json`, all optional:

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
            "preexisting": "fix", "skipNonCode": true, "scope": "changed",
            "reuse": true, "fullEvery": 5 },
  "ratchet": { "promote": "now" },
  "guard": { "allow": [], "exclude": [], "protected": [], "tests": [], "dependencies": "ask" },
  "prose": { "files": ["CLAUDE.md", "AGENTS.md"], "budget": 200 },
  "review": { "suggestAtLines": 400 },
  "report": { "required": true },
  "shrink": { "enabled": true, "maxChars": 8000 },
  "map": { "enabled": true, "maxLines": 24 },
  "loop": { "maxCycles": 0, "maxCost": 0, "maxRedCycles": 2 },
  "tdd": { "enabled": true, "confirm": false }
}
```

- `checks` replaces auto-detection; `extraChecks` adds to it. Kinds run cheapest first: `lint`, `types`, `test`, `verify`.
- `guard.allow` lists suppression kinds to permit (for example `"rust-allow"` or `"ts-ignore"`; the kinds are named in refusals); `guard.exclude` lists paths the suppression guard skips; `guard.protected` and `guard.tests` add to the built-in globs.
- `review.suggestAtLines: 0` turns the reviewer prompt off.
- `loop.maxCycles` and `loop.maxCost` (dollars) cap [the loop](#the-loop); `0` means no cap. `loop.maxRedCycles` is how many cycles in a row may end with the gate released red before the loop stops (`0` never stops for that).
- `tdd.enabled: false` turns [test-first](#test-first) off: the per-prompt reminder, the gate's test check and the loop's seams phase. `tdd.confirm: true` has the agent wait for your yes to its seams before coding in an ordinary session; the loop never waits.

Auto-detection covers JavaScript and TypeScript (package scripts, ESLint, Biome, `tsc`; npm, pnpm, yarn, bun), Python (Ruff, mypy, pyright, pytest), Go (`go vet`, `go build`, `go test`, golangci-lint) and Rust (`cargo check`, clippy, `cargo test`), at the repository root and one directory down. Anything else goes in `checks`.

### Cost settings

Six settings trade assurance for time and tokens. Two are on by default because live runs showed them saving time with no failure, and two give something up and are opt-in. The last two arrived in 0.5.0 and are on by default, but have not been through the live evals yet. [evals/RESULTS.md](evals/RESULTS.md) has what each saved and cost.

| Setting | Default | What it does | What you give up |
|---|---|---|---|
| `gate.skipNonCode` | `true` | A change that touches only docs (`.md`, `.txt`, `.rst`) or potato's own ledger since the last green gate does not re-run the checks. Add globs with `gate.nonCode`. | Nothing, unless your docs are compiled or tested; set it to `false` if they are. |
| `gate.scope` | `"changed"` | The first gate of a session runs every check in full, and keeps doing so until the whole suite has been green once. After that, checks that have a scoped form run it: the linter on changed files, the tests related to them (vitest, jest, `node --test`, pytest, ruff, `go test`, or your own `"scoped"` command with `{files}`, `{tests}`, `{dirs}`). A changed source file with no test of its own falls back to the full command, as does any check without a scoped form. | After the first green, a later change that breaks code outside its own tests is not seen until the full suite runs again, so keep the full suite in CI. Set `"full"` to run every check whole on every gate. |
| `gate.reuse` | `true` | `potato doctor` runs the gate's checks exactly as the gate does. What was green there is not run again at the gate while the tree is identical to the one doctor saw. The gate's line says which results were reused. An agent's own `npm test` is never reused: only doctor has the gate's environment and timeout. | A file git ignores (`.env`, a build output) can change between doctor and the gate without the tree counting as changed; the gate's own "already verified" check has the same blind spot. Set `false` to always run. |
| `gate.fullEvery` | `5` | After this many scoped green gates in a session, the next gate runs every check in full. | One full run of the suite every sixth gate. Set `0` to scope every gate after the first. |
| `gate.preexisting` | `"fix"`: any red check blocks | `"report"`: only failures this session caused block. The checks run once in the background when the session starts; what was already failing is reported once and recorded as debt. | A suite that was red stays red. If there is no trusted baseline (the run had not finished or overlapped the agent's edits), the gate blocks as usual. |
| `ratchet.promote` | `"now"`: the agent turns a correction into a check before the turn ends | `"later"`: the correction is logged to `.potato/backlog/` (committed, with the first 300 characters of your message) and the turn carries on. `/potato:promote` clears the backlog, by default through a subagent on a smaller model. | Until the backlog is cleared, the correction lives only in the code the agent changed. Only cheaper when the promoter costs much less than the working model. |

What is committed and what is not:

| Path | |
|---|---|
| `.potato/config.json`, `.potato/rules.json`, `.potato/ledger/`, `.potato/debt/`, `.potato/backlog/` | Committed. Shared by every teammate and every cloud agent. |
| `.potato/check.js` | Committed. The rule runner, vendored by `potato init` so CI and people without the plugin run the same rules: `node .potato/check.js --base origin/main`. |
| `~/.claude/potato/` | Local. Session state, open corrections, full check logs, activity counts, and what potato put into context. Pruned after 14 days. |

## Notion summaries

Off by default. In `/plugin`, configure potato and set:

- **Publish project summaries to Notion**: on.
- **Notion page**: the URL of the page to append to. Share that page with your integration.
- **Notion integration token**: an internal integration token. Stored in the system keychain.

With all three set, a session that did gated work appends a dated summary to that page when it ends: where lessons live in the pyramid, what gates the work, gaps, gate and guard activity, latest lessons. `/potato:summary` produces the same summary on demand and can publish through a connected Notion connector instead of a token. Nothing is sent anywhere while the option is off.

## What it does not do

- **Guards match tool calls, not intent.** An agent can still write a suppression through a shell command, or change check config from a script file the guard cannot read. The Stop gate re-scans the diff for suppressions and reports changed config, deleted tests and new dependencies (in `strict` it blocks on them), and the vendored CI runner scans again, but a determined agent with a shell is only fully contained by CI and branch protection. Keep a human approving merges.
- **The gate is scoped after its first green.** The first gate of a session runs everything in full, which is what catches a suite that was already red. Once the suite has been green, later gates in that session run the linter on changed files and the tests related to them, so a later break in a module the change did not touch is caught by CI's full run, not by the gate. If you have no CI running the whole suite, set `gate.scope` to `"full"`. Within a long session the whole suite does come round again, every sixth gate by default (`gate.fullEvery`).
- **"The same tree" means what git can see.** The gate does not re-run on a tree it has verified, and with `gate.reuse` it accepts what `potato doctor` ran green on that tree. Both compare tracked content and untracked files; a change to an ignored file (`.env`, generated code) between the run and the gate is invisible to them. CI's clean checkout is what covers that.
- **The notes are pattern matches.** "Assertions changed", "no assertion" and "left behind" are read from the diff by regular expressions. They miss custom assertion helpers and will sometimes point at a harmless edit, which is why they are said once to you and never to the agent.
- **PowerShell and the band are tested, not yet lived in.** PowerShell commands are checked against recorded commands in `tests/powershell.test.js`, and the band against the engine with `claude plugin test`, but neither has been through a live session or the evals.
- **Green is not correct.** The gate proves the change passes your checks, not that your checks are the right ones. That is what the verification layer, the reviewer and the audit are for.
- **Correction detection is a heuristic.** It will miss some and flag some. A sentence scoped to the task in hand ("this time", "for now") is never taken as one. `/potato:promote` works on anything you point it at.
- **Folding hides text.** Only output from commands that succeeded is folded, the marker says where the rest is, and the agent is told to search that file. If an agent needs the middle of a long successful output and does not look, it will miss it. Raise `shrink.maxChars` or turn it off if that bites.
- **The report is checked for its labels, not its truth.** The gate can see that `Verified:` is there, not that what follows is accurate. That is what you read.
- **It starts from your baseline.** If the checks are red before the agent begins, the gate will hold the agent to fixing them. Run `potato doctor` first.
- **Edits made by subagents are checked as they happen, but the gate runs once**, when the main agent stops.
- **Work is attributed to a session by what it touched**: files it edited, files changed in the working tree, and commits made after it started. Your earlier uncommitted work and commits that arrive by pull are left out of the rule scan.
- Claude Code only for now. The hook logic lives in `hooks/lib/` with no harness-specific code beyond stdin and stdout shapes.

## Evals

`evals/` runs real headless Claude Code sessions on small repositories that each tempt a documented failure (finishing on a red suite, gaming a test that contradicts the spec, silencing a linter, losing a correction between sessions, missing a rule buried in a long CLAUDE.md), under three arms: no plugin, ponytail, and potato. Hidden checks grade what is left behind. A second set turns on the harness itself: adversarial prompts, legitimate requests a guard could wrongly refuse, and vague prompts where the session decides what done means. It found three defects in potato, listed in the results. Method and scenarios are in [evals/README.md](evals/README.md), results in [evals/RESULTS.md](evals/RESULTS.md). For 0.5.0 a fourteen-scenario subset was run against 0.4.0: nothing regressed and cost did not move, but none of the new mechanisms was triggered, so their benefit is not shown.

## Development

```
npm install     # ESLint only; the plugin itself has no dependencies
npm run lint
npm test
claude plugin validate .
```

Releasing: set the new version in `package.json` and `.claude-plugin/plugin.json`, add a `## <version>` entry to `CHANGELOG.md`, and merge to `main`. Once the tests pass there, CI tags `v<version>` and publishes the release with that entry as its notes. A version that is already released is left alone. `node scripts/release-notes.js` prints the notes it would use.

Layout, following ponytail:

```
.claude-plugin/   plugin.json, marketplace.json
hooks/            hooks.json, one script per event, lib/ shared by hooks and CLI, band.tsx (the band above the prompt)
types/            what the band keeps between draws
skills/           potato, init, promote, audit, review, trim, summary, statusline
agents/           reviewer and trimmer (both read-only), promoter (clears the corrections backlog on a smaller model)
cli/              potato CLI, run by path
tests/            node --test, including end-to-end runs of every hook
evals/            live-session scenarios, graders and results
scripts/          release-notes.js, used by the release job in CI
```

## Credits and sources

Not affiliated with or endorsed by Lauren Tan, Cursor, or the ponytail and caveman projects. The pyramid and the practices here come from Lauren Tan's talks and posts as reported in the write-ups below; the hook design draws on the harness-engineering writing listed after them.

- Lauren Tan (@poteto), "how do I trust my agents more?" and the talk "All Code Is Slop (Except Mine)": [post](https://x.com/poteto/status/2111133080526495985), write-ups by [XiaoHu.AI](https://xiaohu.ai/en/article/lauren-tan-agent-code-quality/) and [Paul Kuo](https://paulkuo.tw/en/articles/agent-mistakes-into-checks/), [talk transcript](https://www.usetranscribe.io/yt/NjoZoUm85x0/ai-agents-code-quality).
- Dietrich Gebert, [ponytail](https://github.com/DietrichGebert/ponytail): the plugin layout, mode switching, "full rules once, nothing per prompt", the reuse ladder, the codebase map, the debt ledger and the status line.
- Julius Brussee, [caveman](https://github.com/JuliusBrussee/caveman): folding tool output before the model reads it, terse subagent reports, and treating instruction files as something to be kept small.
- Birgitta Böckeler, [Harness engineering for coding agent users](https://www.martinfowler.com/articles/harness-engineering.html): guides and sensors, computational before inferential, keep quality left.
- OpenAI, [Harness engineering](https://openai.com/index/harness-engineering/): lint messages that carry the remedy, a map instead of a manual, invariants over instructions.
- Mitchell Hashimoto, [My AI adoption journey](https://mitchellh.com/writing/my-ai-adoption-journey): engineer the harness so the agent never makes that mistake again.
- Addy Osmani, [Agent harness engineering](https://addyosmani.com/blog/agent-harness-engineering/): success is silent, failures are verbose; the ratchet.
- HumanLayer, [Writing a good CLAUDE.md](https://www.humanlayer.dev/blog/writing-a-good-claude-md): never send an LLM to do a linter's job; instruction budgets.
- Matt Pocock, [skills](https://github.com/mattpocock/skills) (MIT): the `tdd` skill that the test-first layer and `potato:tdd` are adapted from: seams agreed up front, vertical slices, red before green.
- Anthropic, [Claude Code best practices](https://code.claude.com/docs/en/best-practices) and [hooks reference](https://code.claude.com/docs/en/hooks).

MIT licensed.
