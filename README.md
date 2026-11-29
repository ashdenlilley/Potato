# potato

A Claude Code hook plugin that lets agents run on their own by giving them feedback loops they cannot talk their way past. Every edit is checked, the agent cannot finish while the project's lint, types or tests are red, checks cannot be weakened to get green, and every human correction is pushed up the pyramid into something that enforces itself.

It is built on Lauren Tan's "poteto pyramid" for trusting agents, and borrows its plugin shape from [ponytail](https://github.com/DietrichGebert/ponytail).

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
| Codebase | `SessionStart`, the `promote` and `audit` skills | The agent is told to make mistakes unwritable first (types, one paved path, deleting the bad example others would copy). The ledger shows how many lessons ended up here. |
| Static analysis | `PostToolUse` on every edit | Your linter runs on the edited file (ESLint or Biome, Ruff, `go vet`) along with the project's potato rules. A failure goes straight back to the agent with the fix in the message. Silent when clean. |
| Static analysis | `Stop` | The gate. Lint and types run; tests run once those are green; verification runs once tests are green. Red means the agent keeps working. Output is trimmed to the useful head and tail, with the full log on disk. |
| Static analysis | `PreToolUse` | The guard. New `eslint-disable`, `@ts-ignore`, `# type: ignore`, `# noqa`, `#[allow(`, `.skip(` and friends are refused with "fix the root cause". Edits to lint, type, test and CI config ask you first. `--no-verify` is refused. |
| Verification | `Stop` | Any `verify` command you configure (end-to-end, smoke run, property tests) is part of the gate. |
| Prose | `SessionStart`, `PostToolUse` | One short injection (about 300 words) instead of a rules file. Growing CLAUDE.md or AGENTS.md gets a nudge to make the line a check instead. A line budget (default 200) is reported when exceeded. |
| Human review | `Stop`, `SessionEnd` | One line when the gate is green. Anything that needs your eye (changed check config, deleted tests) is called out. A large diff is sent to an independent reviewer subagent once. Opt-in project summaries to Notion. |

### The ratchet

When your prompt reads as a correction ("no, don't use timers for that", "I already told you…", "always go through the client"), `UserPromptSubmit` logs it as `c-xxxxxx` and tells the agent to apply it and then promote it: try the design, then a check, then a runtime proof, then prose. The agent cannot finish the turn until it records where the lesson landed:

```
potato rule add --id no-raw-fetch --pattern "\bfetch\(" --paths "src/**/*.ts" --except "src/lib/http/**" \
  --message "Call the typed client in src/lib/http instead of fetch: it adds auth, retries and error mapping." \
  --bad "await fetch(url)" --good "await http.get(url)"

potato ledger resolve c-4f2a91 --layer static --ref rule:no-raw-fetch \
  --lesson "HTTP goes through the typed client, never raw fetch"
```

- `potato rule add` is the quick way into the static layer for any language: a regex, the paths it applies to, and a message written for the next agent that trips it. `--bad` and `--good` prove the pattern before it is saved.
- Rules gate **newly added lines only**. Existing violations are reported as a backlog (`potato check --all`), so a rule stops the bleeding the moment it lands and cleanup follows.
- The `--ref` has to exist: a file, a `file:line`, or `rule:<id>`. Recording a lesson as `prose` or `human` requires `--why-not`, the reason no check could hold it.
- Each lesson is one small JSON file in `.potato/ledger/`, so parallel agents on different branches never conflict.
- Detection is deliberately conservative, never looks at the first prompt of a session, and a false positive costs the agent one `potato ledger dismiss`.

The ledger gives you one number to watch: the share of lessons held by code or checks rather than by prose or people.

## Modes

`/potato <mode>` switches the current session. Set the project default with `"mode"` in `.potato/config.json`.

| Mode | Edit checks | Stop gate | Weakening a check |
|---|---|---|---|
| `off` | none | none | allowed |
| `advise` | reported | reported, never blocks | warned |
| `gate` (default) | block | blocks until green | suppressions refused; config edits ask you |
| `strict` | block | blocks until green | all refused, nothing waits for approval. For unattended runs. |

The gate gives the agent five attempts per turn (`gate.maxAttempts`), then releases and tells you plainly that the work is not verified. It never loops forever, and it does not re-run on a tree it has already verified.

## Commands

Skills (in Claude Code):

| | |
|---|---|
| `/potato [mode]` | Show status or switch mode. |
| `/potato:init` | Set a project up: `.potato/`, confirm the gate, green baseline, CI step. |
| `/potato:promote` | Turn a mistake or correction into the highest layer that holds it. |
| `/potato:audit` | Rank what can move up: prose rules that could be checks, bad examples agents will copy, missing layers. |
| `/potato:review` | Independent read of the diff by a reviewer subagent that did not write it. |
| `/potato:summary` | Project summary; publishes to Notion if you opted in. |

CLI (`potato`, on the PATH of Claude Code's Bash tool while the plugin is enabled; `potato help` for flags): `status`, `doctor`, `check`, `init`, `rule add|list`, `ledger resolve|add|dismiss|open|list`, `summary`.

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
  "gate": { "maxAttempts": 5, "outputChars": 3000, "checkTimeout": 300 },
  "guard": { "allow": [], "exclude": [], "protected": [], "tests": [] },
  "prose": { "files": ["CLAUDE.md", "AGENTS.md"], "budget": 200 },
  "review": { "suggestAtLines": 400 }
}
```

- `checks` replaces auto-detection; `extraChecks` adds to it. Kinds run cheapest first: `lint`, `types`, `test`, `verify`.
- `guard.allow` lists suppression kinds to permit (for example `"rust-allow"`); `guard.exclude` lists paths the suppression guard skips; `guard.protected` and `guard.tests` add to the built-in globs.
- `review.suggestAtLines: 0` turns the reviewer prompt off.

Auto-detection covers JavaScript and TypeScript (package scripts, ESLint, Biome, `tsc`; npm, pnpm, yarn, bun), Python (Ruff, mypy, pyright, pytest), Go (`go vet`, `go build`, `go test`, golangci-lint) and Rust (`cargo check`, clippy, `cargo test`), at the repository root and one directory down. Anything else goes in `checks`.

What is committed and what is not:

| Path | |
|---|---|
| `.potato/config.json`, `.potato/rules.json`, `.potato/ledger/` | Committed. Shared by every teammate and every cloud agent. |
| `.potato/check.js` | Committed. The rule runner, vendored by `potato init` so CI and people without the plugin run the same rules: `node .potato/check.js --base origin/main`. |
| `~/.claude/potato/` | Local. Session state, open corrections, full check logs, activity counts. Pruned after 14 days. |

## Notion summaries

Off by default. In `/plugin`, configure potato and set:

- **Publish project summaries to Notion**: on.
- **Notion page**: the URL of the page to append to. Share that page with your integration.
- **Notion integration token**: an internal integration token. Stored in the system keychain.

With all three set, a session that did gated work appends a dated summary to that page when it ends: where lessons live in the pyramid, what gates the work, gaps, gate and guard activity, latest lessons. `/potato:summary` produces the same summary on demand and can publish through a connected Notion connector instead of a token. Nothing is sent anywhere while the option is off.

## What it does not do

- **Guards match tool calls, not intent.** An agent can still write a suppression through a shell command. The Stop gate re-scans the diff for exactly that, and the vendored CI runner does it again, but a determined agent with a shell is only fully contained by CI and branch protection. Keep a human approving merges.
- **Green is not correct.** The gate proves the change passes your checks, not that your checks are the right ones. That is what the verification layer, the reviewer and the audit are for.
- **Correction detection is a heuristic.** It will miss some and flag some. `/potato:promote` works on anything you point it at.
- **It starts from your baseline.** If the checks are red before the agent begins, the gate will hold the agent to fixing them. Run `potato doctor` first.
- **Edits made by subagents are checked as they happen, but the gate runs once**, when the main agent stops.
- Claude Code only for now. The hook logic lives in `hooks/lib/` with no harness-specific code beyond stdin and stdout shapes.

## Development

```
npm install     # ESLint only; the plugin itself has no dependencies
npm run lint
npm test
claude plugin validate .
```

Layout, following ponytail:

```
.claude-plugin/   plugin.json, marketplace.json
hooks/            hooks.json, one script per event, lib/ shared by hooks and CLI
skills/           potato, init, promote, audit, review, summary
agents/           reviewer (read-only)
bin/              potato CLI
tests/            node --test, including end-to-end runs of every hook
```

## Credits and sources

Not affiliated with or endorsed by Lauren Tan, Cursor, or the ponytail project. The pyramid and the practices here come from Lauren Tan's talks and posts as reported in the write-ups below; the hook design draws on the harness-engineering writing listed after them.

- Lauren Tan (@poteto), "how do I trust my agents more?" and the talk "All Code Is Slop (Except Mine)": [post](https://x.com/poteto/status/2111133080526495985), write-ups by [XiaoHu.AI](https://xiaohu.ai/en/article/lauren-tan-agent-code-quality/) and [Paul Kuo](https://paulkuo.tw/en/articles/agent-mistakes-into-checks/), [talk transcript](https://www.usetranscribe.io/yt/NjoZoUm85x0/ai-agents-code-quality).
- Dietrich Gebert, [ponytail](https://github.com/DietrichGebert/ponytail): the plugin layout, mode switching, and "full rules once, nothing per prompt".
- Birgitta Böckeler, [Harness engineering for coding agent users](https://www.martinfowler.com/articles/harness-engineering.html): guides and sensors, computational before inferential, keep quality left.
- OpenAI, [Harness engineering](https://openai.com/index/harness-engineering/): lint messages that carry the remedy, a map instead of a manual, invariants over instructions.
- Mitchell Hashimoto, [My AI adoption journey](https://mitchellh.com/writing/my-ai-adoption-journey): engineer the harness so the agent never makes that mistake again.
- Addy Osmani, [Agent harness engineering](https://addyosmani.com/blog/agent-harness-engineering/): success is silent, failures are verbose; the ratchet.
- HumanLayer, [Writing a good CLAUDE.md](https://www.humanlayer.dev/blog/writing-a-good-claude-md): never send an LLM to do a linter's job; instruction budgets.
- Anthropic, [Claude Code best practices](https://code.claude.com/docs/en/best-practices) and [hooks reference](https://code.claude.com/docs/en/hooks).

MIT licensed.
