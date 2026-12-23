# Changelog

## 0.8.0 (2026-12-23)

**Before you upgrade:**

- Potato now needs Claude Code 2.1.287 or later.
- If CI runs `.potato/check.js`, run `potato init` again and commit that file, or CI keeps the old rules.
- The unattended loop refuses to start without a cost cap.
- Permission rules, scripts and aliases that name `bin/potato` must name `cli/potato.js`.
- Corrections no longer hold up finishing, unless you set `"ratchet": { "block": true }`.

**Everything that changed:**

- **An agent can no longer switch Potato off by editing its state, and has to ask before doing it in Claude Code's settings.**
  - Writing, moving or deleting files in `~/.claude/potato` (or `POTATO_STATE_DIR`) is refused in every mode except `off`. That is where the mode and your approvals are kept. Reading them and Potato's own commands work as before.
  - Setting `POTATO_MODE`, `POTATO_STATE_DIR` or `disableAllHooks`, or disabling or removing the plugin, in a Claude Code settings file asks you first, and so does `claude plugin disable`; `strict` refuses. Other edits to those files pass without a word. [What the guard still cannot see](docs/how-it-works.md#limits).
- **An agent can no longer start the unattended loop, and a bug that a failing test already covers needs no new test.**
  - `potato loop run` from the agent's shell is refused in every mode except `off`, and the agent is told what you can type. `/potato loop-indestructible` and your own terminal work as before.
  - A fix is accepted without a test change when a test was red before the session changed anything and the tests pass after it. Breaking code and mending it does not count. [Where the line is](docs/loop-and-test-first.md#a-test-that-was-already-failing).
- **You now install the latest published release, not whatever is on `main`.** The marketplace entry names a release tag, and CI moves it only after the tests have passed and the release exists. If you have Potato installed there is nothing to change: [update as before](docs/configuration.md#updates), and you go from release to release.
- **The plugin download is about half the size.** The raw eval results are left out from this version on; they stay available [at v0.7.0](https://github.com/ashdenlilley/Potato/tree/v0.7.0/evals/results), and [evals/RESULTS.md](evals/RESULTS.md) links to each batch. The manifest now names the oldest Claude Code it works on (2.1.287, the first to draw the band by default), a support link and a [privacy page](PRIVACY.md).
- **Security: local state is private, and pasted text no longer approves anything.**
  - Files under `~/.claude/potato` can be read by your account only on Linux and macOS, including those already there.
  - The activity log keeps the kind of a refused command and no longer its text, which could hold a token. Entries already written go after 90 days; delete `~/.claude/potato/projects/*/events.jsonl` to be rid of them now.
  - A pasted, quoted or fenced log that said "delete the tests" counted as your yes to deleting tests, changing check config or adding a dependency. Only your own words do now, also those after a paste.
  - An `onEdit` command that is not installed is reported to you, not to the agent as a fault in its edit.
- **The test rule and the ratchet raise fewer false alarms.** A logic change still needs a test change, on by default.
  - No test is asked for when only comments, docstrings, blank lines or type annotations changed, or when whole top-level functions were removed and nothing was added. [Where the line is](docs/loop-and-test-first.md#what-needs-no-test).
  - "No tests please" in your prompt is honoured for the session, in `gate` and `advise` mode. You are told once.
  - One "no test" debt entry now covers later changes to the same files in that session, so small exceptions no longer pile up files.
  - The test-first reminder is given at session start, and again after a resume or compaction, not on every prompt.
  - A correction is now a suggestion and does not hold up finishing. `"ratchet": { "block": true }` brings that back; `strict` mode and the loop always do it. Approvals, questions, the terms of a new task and pasted text are no longer taken for corrections.
- **A rule with a runaway pattern no longer freezes potato.** A pattern such as `(a+)+$` could spin on one line until Claude Code cancelled the hook, and nothing was reported. A rule is now stopped after 2 seconds, and named with the file and line it was stopped at.
  - The Stop gate and the edit hook tell the human and do not block, because the agent did not write the rule. `potato check` and the CI runner fail, because a check that did not finish is not a pass.
  - `potato rule add` refuses such a pattern.
  - Re-run `potato init` and commit `.potato/check.js` to get this in CI.
- **The agent no longer waits for a yes to its test seams.** Since 0.7.0 every prompt in an ordinary session told it to get the human's yes before coding, which stalled unattended work. It now names its seams and carries on.
  - `"tdd": { "confirm": true }` in `.potato/config.json` brings the wait back. A value that is not `true` or `false` is named to the human and ignored.
  - The Stop gate still refuses a logic change with no test change in both settings. The loop never waits.
- **Installing potato no longer downloads ESLint.** Claude Code installs any lockfile it finds beside a plugin's `package.json`, and potato's held only development tools. They now live in `dev/` (contributors: `npm ci --prefix dev`). The plugin also has an icon.
- **The command line tool moved from `bin/potato` to `cli/potato.js`,** because claude.ai refuses plugins with a `bin/` folder. Claude Code no longer puts a bare `potato` on the Bash tool's PATH; hooks, skills and agents give the full `node "<plugin>/cli/potato.js" …` command.
  - **Upgrading:** permission rules such as `Bash(potato:*)` no longer match these commands, and scripts, aliases or links that point at `bin/potato` must point at `cli/potato.js`. `claude plugin list --json` shows the install path, which changes with each version.
  - `/potato …` commands, `.potato/` files and `node .potato/check.js` in CI are unchanged.
- **The gate now works in a session potato joined partway through,** for example when the plugin was enabled mid-session. It never saved its starting point there, so changes made through the shell, committed or not, were never gated. It now measures from the next prompt, or from the first Stop, where it says once what it could not measure.
- **The README is rewritten for someone deciding whether to install.** It covers what Potato does, a first session, what it costs, what the evals did and did not show, and everything it runs, sends and stores. Reference detail moved to `docs/`, and development notes to `CONTRIBUTING.md`.
- **Security: the Notion integration token is no longer visible to your checks,** edit sensors, `git` or the loop's `claude -p` sessions. Only the process that sends the summary gets it.
  - `summary --publish` no longer uses a `NOTION_TOKEN` from your environment or a remembered opt-in. To publish on request, use `/potato:summary` with a Notion connector.
- The guard no longer refuses a command that only mentions deleting a test, such as a debt entry or commit message. It now sees deletions inside `sh -c "…"`, `eval`, `$(…)` and their PowerShell equivalents.
- Every on/off setting in `.potato/config.json` must be `true` or `false`. Anything else, such as `"false"` in quotes, keeps the default and is reported.
- Local activity older than 90 days is deleted when a session starts.
- On Windows, a check that times out no longer leaves its test runner and other child processes running.
- A linter run on an edit that takes too long, and any check or linter that prints too much, no longer leaves its child processes running.
- A file you had already changed when the session started is now gated once something changes it again. Before, a change made to it through the shell escaped the rules and the test-first check for the whole session.
- **The gate no longer passes code it never checked** in two cases:
  - When Claude enters another git worktree during a session, edits there are now linted, guarded and gated in that worktree. Before, Potato kept watching only the one the session started in. A tree left with ungated changes is still gated at the next stop.
  - When files change while the checks run, the gate checks again instead of calling the new state green. If they keep changing it says the work is not verified. Files the checks write themselves do not count.
- **The guard and the Stop gate now see a check being hollowed out in a shared file,** such as `"test": "true"` in `package.json` or `ignore = ["ALL"]` under Ruff in `pyproject.toml`. Before, both were silent and the gate was green.
  - The guard asks before an edit changes a script or tool section the checks rely on; `strict` refuses. The Stop gate names any that differ from the commit the session started at, however they were changed; `strict` blocks. Dependencies, versions, other scripts and new checks pass as before.
  - Creating `.potato/config.json` now asks too, not only changing it, because the hooks run its commands outside Claude Code's sandbox. `/potato:init` still creates it without a question.
- **The guard stops fewer ordinary commands, and misses fewer real ones.**
  - `npm install 2>&1 | tail -5` no longer asks about a dependency called `2>&1`, and code such as `node -e "….map(k=>k)"` that only reads `package.json` is no longer refused as writing it. A function named `fit(` counts as a focused test only in a test file.
  - Skipping the commit hooks is now also seen inside `bash -c "…"` and `(…)`, after `env`, `time`, `timeout` or `then`, and with `core.hookspath` in any case.
  - "Remove the console.log calls from the tests" no longer counts as a yes to deleting the tests. The tests, or the file by name, must be what the prompt asks to remove.
  - Re-run `potato init` and commit `.potato/check.js` to get the `fit(` change in CI.
- **You can approve a skipped test or a suppression.** In `gate` mode, in a terminal session, the guard now shows you the exact lines and asks, where it used to refuse even what you had asked for.
  - Your yes holds for those lines in that session, and is recorded in `.potato/debt/`. Commit that entry with the change and CI accepts them too, once you re-run `potato init` and commit `.potato/check.js`.
  - The agent is told to find out first why a test fails that it is asked to skip, and to fix the code if that is what is wrong.
  - It is still refused in `strict` mode, the loop, `claude -p`, `bypassPermissions` and `dontAsk`, and in the VS Code and desktop apps, where potato cannot yet tell that a person would see the question.
- **Potato says plainly when nothing was checked, and why.**
  - A project with no lint, type or test command is named at session start and at the first Stop after a change. Before, that note could be lost behind a red result.
  - A check that could not start, because its command or the project's packages are not installed, is reported as that, with what to install. It still blocks and is never counted as verified.
  - When the gate hands back, it includes the first line of the first problem.
  - The status line and band follow every Stop. They stayed red after a pass that ran no check; they now show green only if checks passed, and `○ nothing checked` otherwise.
  - `advise` mode reports to you only. What it told the agent at Stop kept the agent working.
  - The band is one line that fits the terminal. At 80 columns its buttons are not drawn; `/potato-band` still hides it.
- One damaged line in the local activity log no longer makes the summary report no activity at all.
- **The unattended loop (`/potato loop-indestructible`) needs a cost cap and can be stopped at once.**
  - **It does not start without a cap:** `loop.maxCost`, or `--max-cost <dollars>` when starting it. Each session gets what is left as `--max-budget-usd`. **Upgrading:** a loop that ran without a cap is refused until you set one.
  - **`/potato loop off` ends the running session** and what it started, and says so if it could not. Before, that session finished its turn first.
  - **A session that dies without reporting its cost counts as all it was allowed,** not as nothing, so it ends the loop.
  - **It neither starts nor goes on in `off` or `advise` mode,** where nothing would hold back a session with no permission prompts.
  - **A second driver can no longer start beside the first** after the machine slept. A dead driver is told from a sleeping one by its process, not by the age of its lock, and the session it left running is ended before another starts.
  - On Windows, a loop whose driver died no longer refuses at times to start again, and stopping it on a busy machine waits for the driver instead of reporting at once that it is not confirmed.
- **The gate no longer blocks a session over work that is not its own or not finished.**
  - A session that changed nothing is told about files another open session changed in the same folder, and not blocked over them. One that ran any command that might write files is gated as before.
  - While a background agent, or a background command that may change files, is running, the gate waits: it says so, uses no attempt and runs when that work ends. Servers and watchers do not hold it up.
  - Forked sessions (`/fork`, `/branch`, `--fork-session`) now get Potato's instructions and a baseline of their own.
- **The plugin is listed as "Potato Gate".** Only the name you see changes: the id `potato`, the `/potato` commands and `.potato/` stay, so installs keep working. The descriptions and README say plainly what it does and drop claims that did not always hold, and `docs/examples.md` shows three examples with real output.

## 0.7.0 (2026-12-10)

- **Test-first, on by default.** Adapted from Matt Pocock's `tdd` skill. `"tdd": { "enabled": false }` in `.potato/config.json` turns all of it off.
  - **Every prompt** in an ordinary session now carries a short reminder before the agent explores: name the seams to test at, get the human's yes, then one failing test and one minimal change per slice. Ordinary prompts used to add nothing to context; this adds about 130 tokens each.
  - **The Stop gate refuses a logic change with no test change** since it was last green. Logic is a JavaScript, TypeScript, Python, Go or Rust file that is not a test. `potato debt add --what "no test: <why>" --upgrade "<when>"` passes that one change, so every exception is on the record. A plain rename trips it too. In `advise` mode it is reported.
  - **The loop has a seams phase before research** (`.potato/loop/<cycle>/0-seams.md`): with a goal, the seams it will be tested at; without one, the seams the repository is already tested at. Research must name a seam, the adversary confirms or rejects each in the challenge, and the build note needs a `Red:` line naming the failure seen before the fix. A loop already running keeps its four phases.
  - **New skill `potato:tdd`** for what no hook can check: what a good test is.

## 0.6.13 (2026-12-03)

0.6.2 to 0.6.12 were never released on their own. Their changes ship in this release and are listed below under the version they were developed as.

- **An out-of-date `.potato/check.js` is now named.** The rule runner vendored by `potato init` was never compared with the plugin again, so CI kept an old runner, missing every fix to it since, while the hooks ran the new one.
  - The runner now carries the release its code last changed in. A release that leaves the runner alone does not move it, so users are told only when CI really runs different rules.
  - `potato doctor` prints a `gap:` line when `.potato/check.js` is older than the plugin's, and the Stop gate tells the human once per session. It never blocks and is never sent to the agent.
  - A copy vendored before 0.6.13 has no release mark and counts as older. Re-run `potato init` and commit `.potato/check.js`.
- **`potato init` no longer downgrades the runner.** When `.potato/check.js` comes from a newer potato, for example committed by a teammate on a newer plugin, `init` keeps it and says to update the plugin instead. A newer or reformatted copy is never reported as out of date.
- **A repository whose path contains `;` (Windows) or `:` (Linux, macOS) is checked in full.** The temporary index that pairs files moved with a plain `mv` named the repository's objects in an environment variable that git splits on those characters. Under it every tracked change vanished from the diff, and the Stop gate passed with nothing checked. The objects are now named in the temporary index's alternates file, and the index is proven able to read them before it is used. If it cannot, a plain `mv` reads as a delete plus a new file, as before 0.6.8.

### Developed as 0.6.12

- **A `package.json` that starts with a byte-order mark is now read.** Windows PowerShell 5.1's `Set-Content -Encoding UTF8` and some Windows editors write that mark, and npm reads past it. potato did not:
  - **Check detection** found no `lint` or `test` script. The gate ran no JS checks and reported "no checks detected".
  - **New dependencies** in it were not seen by the guard, the Stop gate or `potato size`.
  - **Once npm rewrote the file without the mark,** every existing dependency read as new. In strict mode the gate then blocked.
- **The CI runner (`.potato/check.js`) now reads a `.potato/config.json` that has the mark,** as the hooks already did. Before, it ignored `guard.allow` and `guard.exclude` there and failed on what the hooks allowed. Re-run `potato init` to refresh a vendored `.potato/check.js`.

### Developed as 0.6.11

- **Windows: the "assertions changed or removed in existing tests" note no longer disappears when many tests are edited.** About 200 edited test files under long paths overflowed the git command line, and the note said nothing.
  - The paths now go to git in batches that each fit on the command line, and the 200-file cap is gone.
  - Test files with a space or a non-ASCII character in the name are now named correctly in the note, instead of as git quoted them.
  - Moved tests had a cap of 200 files too; it is gone.

### Developed as 0.6.10

- Moving a file (with `git mv` or a plain `mv`) no longer counts every line in it as new.
  - **Before:** moving a 450-line file and changing one line made the Stop gate block with "this is a large change (450 lines)" and send the agent to the reviewer. The size line said "+450 source".
  - **Now:** a moved file counts the lines changed in it, as git counts them against its old path, so that move is "+1 source" and asks for no review.
  - A rename still does not hide a rewrite: lines rewritten or reordered in a moved file count as they would in place.
- `potato size` counts a `git mv` the same way. A plain `mv` there still reads as a new file until it is added to git.
- **Windows: a change touching a few hundred files with long paths was counted as 0 lines.** The paths went to git on one command line, which overflowed, and the empty answer read as nothing changed. A large change could then skip the review prompt, and the size line said "+0".
  - The counts now come from one diff of the whole tree, with no path list.
  - The size line also reads paths with non-ASCII characters correctly, where git used to print them quoted.

### Developed as 0.6.9

- A test that is moved (with `git mv` or a plain `mv`) and loses an assertion is now named in the Stop gate's "assertions changed or removed in existing tests" note, as a test edited in place already was. Before, moving a test and weakening it passed without a word, in strict mode too; 0.6.8 had listed this as still open.
- An assertion counts as changed when the new file has no identical line, so a re-indented assertion counts, as it does in place. So does a first line changed only by an editor adding a byte-order mark. Line endings and trailing spaces do not count, and neither does moving lines around within the file. The old versions of all moved tests are read in one git call. A moved test too large to read (over 2 MB) is left out rather than reported as having lost every assertion.

### Developed as 0.6.8

A file moved with a plain `mv` (or `Move-Item`) is now a move to potato, as one moved with `git mv` already is, not a deleted file plus a new one.

- **Before:** until the next `git add`, git does not pair such a move, so potato read every line of the moved file as written this session.
  - The Stop gate went red, and the check after each edit blocked, on rule violations and suppression comments the file already had.
  - In strict mode, a test file moved this way was reported as "tests deleted".
- **Now:** potato pairs new files with deleted ones as git would after `git add`, on a throwaway copy of the index. Your index and `.git` are never written.
  - It pairs only when the session both deleted a tracked file and created a new one, and only files the session created. A file that was already untracked when the session started, such as a merge tool's `.orig` copy, is never paired with a test the session deletes.
  - If the copy cannot be made, a move reads as a delete plus a new file, as before.
- **A move still counts at the path it leaves.** This also fixes a gap that `git mv` always had.
  - Moving protected check config elsewhere is a change to it. Moving `.potato/rules.json` to `.potato/rules.off.json` turns every rule off, and until now it went unreported.
  - Moving a test to a path that is not a test deletes it.
  - Renaming a source file to a backup name such as `a.js.bak` is reported as a deleted source file and a leftover.
- **Still open:**
  - A moved test that also lost assertions is not flagged. That was already true for `git mv`. Until now a plainly moved test at least blocked as "tests deleted" in strict mode.
  - `potato check` still reads a plainly moved, uncommitted file as new. In CI every file is committed, so git pairs the move there.

### Developed as 0.6.7

Your own git settings no longer change what potato reads from git.

- **`diff.relative = true`, with potato set up in a subdirectory:** a further edit to a tracked file outside that directory, one already changed since the last commit, did not make the Stop gate run its checks again, so a check that read that file could stay green on a stale run. The first edit to such a file was seen. 0.6.6 said a change anywhere in the repository re-runs the checks; with this setting that was not true until now.
- **`diff.mnemonicPrefix = true`:** the Stop gate's note about changed test assertions named the file as `w/tests/...`. It now names it as it is.
- Signed commits shown under `log.showSignature = true` are no longer read as file names.
- For maintainers: the eval graders and size counts are no longer thrown off by `diff.noprefix`, `diff.mnemonicPrefix`, `diff.external` (difftastic), `color.ui = always` or `status.showUntrackedFiles = no`, and the test suite now runs under a set of such settings, so code that assumes git's defaults fails in tests first.

### Developed as 0.6.6

potato set up in a subdirectory of a repository (`pkg/.potato`, with git one level up, as in a monorepo package) now checks what it says it checks.

- **Before:** git names most paths from the top of the repository, and potato read them as relative to `pkg/`, so nothing matched and nothing said so.
  - The Stop gate ran the checks but not the project's rules.
  - `potato check` and the CI runner (`node .potato/check.js --base ...`) reported "clean" on a change that broke a rule.
  - A strict session could change `.potato/config.json` or take a rule out of `.potato/rules.json` without being blocked.
- **Now:** every path potato reads from git is relative to the directory that holds `.potato`, and changes outside it are left out, as they are not that setup's to check. A file moved into or out of that directory reads as new or deleted there, so a test file moved out counts as a deleted test in strict mode. A change anywhere in the repository still makes the gate run its checks again, since they can read files outside the directory. The loop still refuses to start while anything in the whole repository is uncommitted, since its commits take all of it.
- Moved files under a subdirectory setup are now paired with their old path, which 0.6.5 left out.
- Re-run `potato init` to refresh a vendored `.potato/check.js`. A setup at the top of the repository behaves exactly as before.

### Developed as 0.6.5

- A file moved with `git mv` no longer blocks the agent on every edit to it. Before, the check that runs after each edit read every line of a moved file as new, so a rule violation the file already had came back as "fails a check. Fix the root cause now", while the Stop gate on the same change was green. Now that check compares a moved file with the path it came from, as the Stop gate and the CI runner have since 0.6.2. It asks git about moves only when an edit already has a hit, so a clean edit costs nothing extra.
- Still read as all new: a file moved with a plain `mv` and not yet added to git, a moved file edited so heavily that git no longer pairs it with the old path, and any moved file when `.potato` is set up in a subdirectory of the repository rather than at its top.

### Developed as 0.6.4

A `.potato/config.json` that cannot be used is now said out loud, instead of quietly replaced by the defaults.

- **Before:**
  - A trailing comma or another JSON typo turned `strict` into `gate`, replaced the project's checks with auto-detected ones (or none), and dropped extra protected paths and the loop's caps. Only the agent was told.
  - A strict session with a failing check could finish green with "nothing to gate on".
  - A file holding `null` crashed every hook.
- **Now:**
  - Reading the settings never throws.
  - Each problem falls back to the default for that part only, and is named:
    - a file that cannot be read;
    - JSON that does not parse;
    - a top level that is not an object;
    - a section that is not an object;
    - an unknown `mode`;
    - a `checks`, `extraChecks` or `onEdit` that is not a list of checks;
    - a check entry with no `run` command (it is dropped);
    - a list setting (`gate.nonCode`, `guard.allow`, `exclude`, `protected`, `tests`, `prose.files`) that is not a list.
  - One check object on its own still counts as a list of one under `extraChecks`, as before. Under `checks` it is still not a pin, and the project's own checks are still detected, but it is now named. One glob string in a list setting counts as a list of one. A leading byte-order mark is accepted.
- **Who hears about it:**
  - **The Stop gate** tells you once per session, whatever its result, without blocking the agent.
  - **`potato doctor`** names the problem first, and no longer reports "All green" for checks that ran on the defaults.
  - **The loop** will not start on such a file, before it makes its branch. **The indestructible loop's driver** ends a loop already running rather than run without its caps.

### Developed as 0.6.3

A `.potato/rules.json` that cannot be read no longer passes as clean.

- Before, a merge-conflict marker, a JSON typo or a misspelt `"rules"` key turned every project rule off. A bad regex turned that one rule off. Nothing a human looks at said so. The CI runner printed the error to stderr and exited 0 with "clean". `potato check` did the same. The Stop gate said nothing.
- Now the CI runner exits 2 and `potato check` fails, naming the problem. The Stop gate tells you once per session, whatever its result, without blocking the agent.
- Reading the file never throws. Before, a file holding `null` crashed the Stop gate, so lint, types and tests did not run either.
- Every shape problem is reported: no `rules` array, a rule that is not an object, a rule with no `pattern`, a `paths` or `except` that is not a list of globs, a pattern that does not compile, and a pattern that matches the empty string. The rules that can run still do. A leading byte-order mark is accepted, by the gate too.
- `potato rule add` refuses to write to a file it cannot read. `potato rule list` shows the rules that run, then says which do not.
- Re-run `potato init` to refresh a vendored `.potato/check.js`.

### Developed as 0.6.2

- A moved or renamed file no longer fails the rule runner. Before, `node .potato/check.js --base origin/main` read every line of a file moved with `git mv` as new, so a suppression or a rule violation it already had failed CI. Custom rules in `potato check` and the Stop gate did the same. Now a moved file is compared with the path it came from, and only lines the change adds are checked. Re-run `potato init` to refresh a vendored `.potato/check.js`.
- File paths are passed to git literally, so a file such as `pages/[id].js` is no longer read as a pattern that pulls in the lines of `pages/i.js`. Before, that applied to every changed file whose name had `[`, `*` or `?` in it.
- Still read as all new: a file moved with a plain `mv` and not yet added to git, and a moved file in the checks that run after each edit.

## 0.6.1 (2026-12-02)

Fixes from a second independent review of the loop. Each comes with a test that fails without it.

- The "in a row" brakes count one kind of cycle. Before, a red cycle did not reset the count of cycles where nothing survived the challenge, a green empty cycle did not reset the red count, and the "make the gate green first" note outlived the red it was about. An empty or nothing-worth-doing cycle that ends with the gate still red (advise mode) now counts and is marked as red.
- Cache directories (`node_modules`, `__pycache__`, `.venv` and the rest that `git status` is already read without) are no longer committed by a cycle. Before, the clean-tree check ignored them but the cycle commit staged them.
- A human stop (`/potato loop off`, `potato loop stop`) is written to its own file, which the hook and the driver never write. Before, a hook or driver that had read the state just before the stop could write it back as running. The "stopped in cycle N" message names the cycle the stop landed in.
- One driver per loop is held by a lock file the driver keeps fresh, not by a pid. A driver that died leaves a lock that goes stale and is taken over; before, a reused Windows pid could refuse a resume for good.
- On Windows the driver passes `claude` one command string, not an argument list with `shell: true`, which Node deprecates and warned about on every session.
- The stand-in `claude` in the tests now fails unless the loop prompt arrives on stdin, so that test checks what its name says.
- A research title that starts with "Cycle N:" no longer repeats it in the commit message.

## 0.6.0 (2026-12-02)

The loop: research, challenge, build, audit, commit, and round again, with nobody in between.

- `/potato loop-fragile [goal]` runs it in the current session. The Stop hook hands the agent one phase at a time and does not let it go until that phase's note is in `.potato/loop/<cycle>/`. The challenge and the audit count only if their subagent ran in that phase, which is read from the transcript. Without a goal, research picks the most valuable change it can find in the repository.
- `/potato loop-indestructible [goal]` (or `potato loop run` from a shell) starts a detached driver that runs each cycle in a fresh `claude -p` with `bypassPermissions`, so context never fills. A crashed session is resumed at the same phase, with backoff.
- New read-only `potato:adversary` subagent for the challenge phase. The audit uses `potato:reviewer`.
- Every cycle is committed on a new `potato/loop-<time>` branch. Nothing is pushed. A loop will not start on a tree with uncommitted changes, which the first cycle would otherwise commit as its own.
- It stops on `/potato loop off` or `potato loop stop`, when research finds `NOTHING WORTH DOING`, at `loop.maxCycles`, at `loop.maxCost` (indestructible only), after `loop.maxRedCycles` (default 2) cycles in a row that ended red (in `advise` mode too), when a phase is still undone after three reminders, after three cycles in a row in which nothing survived the challenge, and after five driver sessions in a row with no progress. A fragile loop also ends with its session. A stop that lands while the hook is committing is not overwritten.
- One driver per loop. The driver hands `claude` its prompt on stdin and goes through the shell on Windows, so npm's `claude.cmd` works.
- Inside a loop the end-of-task report and the large-change review prompt are skipped, because the audit phase does that job.
- The gate now returns its outcome instead of printing it, so the loop can act on it. Its behaviour outside a loop is unchanged.

## 0.5.0 (2026-12-02)

Chosen from a review of twenty techniques for agent code quality and cost. Most were rejected: the failures they target did not occur in the 740-run suite, and every defect that suite did find was a guard refusing legitimate work. What follows closes gaps in checks potato already had, stops work being done twice, and adds no new refusals beyond three skip markers.

Gaps closed:

- The PowerShell tool is guarded and folded like Bash. Before, no hook matched it, so on Windows a suppression, a test deletion, a check-config write or a `--no-verify` sent through PowerShell was not seen until the Stop gate. Its cmdlets and aliases, here-strings and backslash paths are read.
- Skips that were missed are refused: Go `.Skip()`, `.Skipf()` and `.SkipNow()`, `pytest.skip()` and `pytest.xfail()` calls, `self.skipTest()`, `raise SkipTest`, `@pytest.mark.xfail`, `unittest.expectedFailure`. The call forms count only in test files, where they can mean nothing else. `guard.allow` takes the new ids `go-skip` and `py-skip-call`.
- `potato rule add` requires `--bad`, one line the rule must catch. A rule that was never tried against its mistake can protect nothing and still be recorded as a lesson.
- With `gate.scope: "changed"`, a session never ran the whole suite again after its first green gate. `gate.fullEvery` (default 5) makes the gate after that many scoped green ones a full run.

- On Windows, saving a state file failed outright when another process was reading it at that moment, because Windows will not replace an open file. A hook that hit it crashed and its checks did not run; the background baseline run for `gate.preexisting: "report"` died silently. Found as an intermittent test failure while building this release. The save now retries for the few milliseconds the reader needs.

Less work done twice:

- `gate.reuse` (default on): what `potato doctor` ran green is not run again at the gate while the tree is the one doctor saw. Doctor uses the gate's own runner, environment and timeout, and the gate's line marks each reused result. A first design also accepted the agent's own run of a check command; the independent review of this release showed three ways that passed a red check as green (a command that only mentions doctor, `diff` and `grep` reaching the success hook with a non-zero exit, and a check that fails only under the gate's `CI=1`), so nothing is inferred from shell commands.
- When the same failures come back after a change, the block says so once and points at `git diff <session start>`. The attempt budget is unchanged.

Context:

- Across a compaction the files the session changed, the last gate result and open corrections are given to the summary (`PreCompact`) and read back from disk afterwards (`SessionStart`).
- Every character a hook hands the model is counted per session. `potato doctor --tokens` reports it by hook, with what folding kept out and how many check runs were reused.

For the human:

- The gate mentions, once each and never as a block: assertions changed or removed in existing tests, a new test file with no assertion, source files deleted, and debugger statements or `.orig`, `.rej`, `.bak` files left behind.
- `potato doctor --rules` lists useful lint rules the project's own linter has switched off (ESLint `no-empty`, `no-debugger`, unused variables, `no-explicit-any`; Ruff `E722`, `BLE001`, `S110`, `F841`, `T100`; golangci-lint `errcheck`). Nothing is enforced by potato: once on, the linter holds them on every edit.
- The status line shows the session's cost and context fill, and what potato itself added to and kept out of the context. On a Claude Code that loads hooks modules (tested on 2.1.334) the same facts are a band above the prompt, with buttons for the reviewer and the trim review; `/potato-band` hides it.

Not done, and why: a guard on error-swallowing code (it would refuse the correct answer to our own `swallowed-errors` scenario), clone detection, a re-read cache (Claude Code has one), a performance-measurement requirement, and a requirements checklist. A per-edit type check stays a manual `onEdit` entry.

Evals: a fourteen-scenario subset against 0.4.0 on Haiku and Fable (112 sessions). Nothing regressed (42 of 42 and 14 of 14, against 41 of 42 and 14 of 14) and cost did not move. None of the new mechanisms was triggered in those runs, so they show the release is safe over 0.4.0, not that the new features help; in particular no agent ran `potato doctor`, so `gate.reuse` had nothing to reuse. Two wordings that steer agents to doctor were then tried: agents ran it in half the sessions and the gate reused it, but time and cost did not move and a docs-only change got slower, so the wording was not kept. The eval graders now find Python on Windows, `evals/run.js --regrade` grades a recorded run again, and the runner no longer lets a session pick up a potato command from the shell that launched it. PowerShell coverage and the band have not been used in a live session.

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
