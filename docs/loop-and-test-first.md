# The loop and test-first

`potato <command>` is short for `node "<plugin>/cli/potato.js" <command>`; see [Commands](commands.md#the-command-line-tool).

Neither of these has been through [the evals](../evals/RESULTS.md).

## The loop

Only start it on a repository you trust an unattended agent with. It works until something stops it, and with `loop-indestructible` no permission prompt protects you: a cost cap and Potato's own hooks are what holds it.

`/potato loop-fragile [goal]` and `/potato loop-indestructible [goal]` put the agent in a cycle with no human in between:

0. **Seams.** Only with [test-first](#test-first) on, which is the default. Before any research the agent names the seams the goal will be tested at. With no goal, it maps the seams the repository is already tested at (`0-seams.md`).
1. **Research.** With a goal, the next step toward it. Without one, the most valuable change the agent can find in the repository. Written to `.potato/loop/<cycle>/1-research.md`.
2. **Challenge.** The `potato:adversary` subagent tries to refute the research against the code. What survives goes in `2-challenge.md`.
3. **Build.** The surviving plan is implemented, and the gate holds it until it is green (`3-build.md`).
4. **Audit.** The `potato:reviewer` subagent reads the cycle's diff and the agent fixes every blocker it reports (`4-audit.md`). The cycle is then committed and the next one starts.

The Stop hook enforces each phase. The agent is not let go until the phase's note exists, and the challenge and audit do not count unless their subagent ran in that phase (read from the transcript).

The loop starts on a new `potato/loop-<time>` branch and commits the whole working tree once per cycle, except cache directories such as `node_modules` and `__pycache__`. So it refuses to start on a tree with uncommitted changes, and you should not edit that checkout while it runs. It never pushes. The end-of-task report and the large-change review are switched off inside a loop, because the audit phase does that job.

| | fragile | indestructible |
|---|---|---|
| Runs in | the session you typed it in | a detached driver (`potato loop run`) that starts a fresh `claude -p` for each cycle |
| Context | grows; relies on compaction | clean every cycle |
| Permissions | the session's own | `--permission-mode bypassPermissions` |
| Potato mode | the session's own | the project default (`"mode"` or `POTATO_MODE`), not the mode of the session you started it from. It must be `gate` or `strict`: in `off` or `advise` the loop does not start, and a running one ends |
| A crash | ends the loop with the session | a session that reported its cost is followed by another on the same phase; five in a row with no progress end the loop. One that did not report it uses up the cap (below). One driver per loop: a second `potato loop run` is refused while the first is alive, even after the machine slept |
| Cost cap | not measured | required: `loop.maxCost` or `--max-cost` |

**The cost cap.** `/potato loop-indestructible` does not start without one. Set `"loop": { "maxCost": 20 }` in `.potato/config.json` and commit it, or give it for one loop: `/potato loop-indestructible --max-cost 20 <goal>`. The amount is in US dollars and yours to choose; Potato has no default. With both, the lower applies.

- Each session is started with `--max-budget-usd` set to what is left. Claude Code checks that against its own estimate, which can differ from your bill, and a session can go somewhat past it. Leave headroom.
- A session that was killed or crashed does not say what it cost. It counts as everything it was allowed, which is all that was left, so the loop ends there. `/potato loop` shows how much of the total is assumed.
- `potato loop run --max-cost <dollars>` takes up a loop whose driver died or was interrupted. The cap counts from the start of the loop, so give a higher one if the first is used up.

One session of the indestructible loop is stopped after four hours.

It stops:

- when you type `/potato loop off`, or run `potato loop stop` from any shell. The indestructible loop's running session is killed within about a second, with what it started, and you are told if that could not be confirmed. Work it had not committed stays in the tree. On Windows, a program it left in the background whose own parent had already exited is not found; on macOS that can happen for the system's own programs;
- when research writes `NOTHING WORTH DOING`;
- at `loop.maxCycles` (off by default) or the cost cap;
- after `loop.maxRedCycles` cycles in a row that ended with the gate red (default 2). Each is committed as it was, marked `(gate red)`, and the next cycle is told to fix it first. In a fragile loop in `advise` mode red never blocks but still counts here;
- when a phase is still not done after three reminders;
- after three cycles in a row in which nothing survived the challenge. After one, the next cycle researches again and is pointed at what was refuted;
- for the indestructible loop, when `.potato/config.json` cannot be read, because its caps may be lost, or when Potato's mode becomes `off` or `advise`.

`/potato loop` or `potato loop status` says where it is. The driver logs to `loop.log` in [Potato's state directory](configuration.md#files).

With `bypassPermissions` Claude Code itself asks nothing. Potato's hooks still run. In `gate` mode, Potato's own questions (check config, deleted tests, new dependencies) are refused in a headless session and asked in an interactive one (a suppression is refused in both), so a fragile loop in `gate` mode can stop to ask you. Use `strict` if that matters.

## Test-first

On by default. `"tdd": { "enabled": false }` turns all of it off.

- **Every prompt** in an ordinary session carries a short reminder (about 130 tokens) before the agent explores: name the seams it will test at and carry on, with one failing test and one minimal change per slice. A seam is a public boundary where behaviour shows without reaching inside. The agent does not wait for you; set `"tdd": { "confirm": true }` to have it get your yes to the seams first.
- **The Stop gate** refuses a change to logic that comes with no change to a test file since the gate was last green. Logic is a JavaScript, TypeScript, Vue, Svelte, Astro, Python, notebook, Go or Rust file that is not a test. The only other way through is `potato debt add --what "no test: <why>" --upgrade "<when it needs one>"`, which covers that change and not the next. In `advise` mode it is reported, not refused. A plain rename or a pure refactor trips it too, and takes the debt entry.
- **In the loop** nobody is there to agree seams, so the seams phase writes them down, the research has to name one, and the `potato:adversary` subagent confirms or rejects each in the challenge. The build phase is not done until its note has a `Red:` line naming the failure seen before the fix.
- **The `potato:tdd` skill** holds what no hook can check: what a good test is, and the tests not worth keeping.

The gate cannot see the order things were written in. It holds "a logic change has a test change", not "the test came first".
