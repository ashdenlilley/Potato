# A typo in .potato/config.json silently drops the project's checks and mode

## From earlier cycles

- **Cycle 2** made an unreadable `.potato/rules.json` visible: CI exits 2, `potato check` fails, and the gate tells the human once per session through `unreadRules()` in `hooks/potato-gate.js`. Its audit left the same problem for `.potato/config.json` as the first open item.
- **Cycle 1** left the per-edit moved-file gap.
- Nothing has been refuted so far. This cycle takes the config gap, because its failure is worse than the rules one: it silently replaces the project's own checks and mode, not just its pattern rules.

## The problem

`rt.loadConfig` (`hooks/lib/runtime.js:169-187`) handles `.potato/config.json` in three ways:

- **Invalid JSON.** It falls back to the defaults and puts the message in `cfg.error`.
- **Valid JSON that is not an object** (`null`). It throws, because `user[k]` is read off `null` at `hooks/lib/runtime.js:181`.
- **Wrong shapes.** It accepts them unchecked: a section that is not an object, a `mode` that is not a mode (`rt.defaultMode` quietly turns it into `gate`, `hooks/lib/runtime.js:194-197`), or `checks` that is not a list.

What the defaults mean in practice:

- `mode: strict` becomes `gate`. The guard then asks where it used to refuse, and the gate stops blocking on changed config and deleted tests.
- The project's `checks` give way to auto-detection, which may find other commands, or none at all.
- Extra `guard.protected` paths are no longer protected.
- `loop.maxCycles` and `loop.maxCost` caps are gone.

Only two places mention the error:

- the SessionStart context, which goes to the agent (`hooks/lib/instructions.js:88`);
- `potato status`, which the human has to run.

The Stop gate never mentions it. `potato doctor` (`bin/potato:111-132`) does not either: it runs the default checks and either reports "All green" or fails with "no checks detected. Add them under "checks" in .potato/config.json", as if the human had never added them.

## Evidence (reproduced)

The script is `C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\config-repro.js`, run with `node <script> C:/Developer/Potato`. It uses the repository's test helpers. Each project has `{"mode":"strict","checks":[{"name":"unit","kind":"test","run":<a command that fails>}]}`, then SessionStart, an edit, and Stop.

- **The valid file:** Stop blocks, `RED … ✗ unit`. `potato doctor` exits 1 on `unit`.
- **The same file with one trailing comma:**
  - Stop returns `{"systemMessage":"potato: nothing to gate on, no lint, type or test command was detected. Run /potato:init."}`. The work finishes, the failing check never runs, and the config is not mentioned.
  - `potato doctor` says "no checks detected. Add them under "checks"…".
- **`null`:**
  - SessionStart, Stop and `potato doctor` all crash with `TypeError: Cannot read properties of null (reading 'gate')` at `hooks/lib/runtime.js:181`.
  - The Stop hook reports that its checks did not run. That is visible, but every hook is down: the guard, the per-edit checks and the gate.

## Proposed change

1. **`hooks/lib/runtime.js` `loadConfig`:**
   - It never throws.
   - A top-level value that is not a plain object is an error, and the defaults are used.
   - It also reports, while using the default for that part:
     - a section (`gate`, `guard`, `loop` and the rest) present but not a plain object;
     - a `mode` that is not one of `off|advise|gate|strict`;
     - `checks`, `extraChecks` or `onEdit` present but not a list (or `null`, where `null` means auto-detect).
   - All messages go in `cfg.error` as one string, naming `.potato/config.json` and what was set aside. The rest of a valid file still applies.
   - A leading byte-order mark is stripped, as cycle 2 did for `rules.json`.
2. **`hooks/potato-gate.js`:** generalise cycle 2's `unreadRules()` so the same once-per-session, any-result message also covers `cfg.error`: `potato: .potato/config.json … This session runs on potato's defaults for that.` It does not block. The file is protected, and the human owns it.
3. **`bin/potato` `cmdDoctor`:** print the config error before running the checks, and exit 1 at the end even when they are green, saying the checks that ran were the defaults, not the project's. `doctor` is how a human confirms the baseline, and today it confirms the wrong one.

Skipped:

- The CI runner's own read of `config.json` (`hooks/lib/rules.js` `main()`). On a parse failure it drops `guard.allow` and `guard.exclude`, which only makes CI stricter, so it fails closed and visibly.
- The guard and the per-edit check. The agent already gets the error at SessionStart.

## Verification

- **`loadConfig` unit tests** (a new test in `tests/settings.test.js`, which covers config):
  - `null`, `[]`, `"x"`, `{"gate":"x"}`, `{"mode":"strcit"}`, `{"checks":{}}` and a BOM-prefixed valid file never throw.
  - Each bad case sets `cfg.error` naming the problem.
  - The good parts of a partly bad file still apply: `{"mode":"strict","gate":"x"}` keeps `strict`.
  - The BOM file loads clean.
- **End-to-end gate test:** the trailing-comma case from the reproduction.
  - The Stop `systemMessage` names `.potato/config.json`, once per session.
  - With `null`, SessionStart and Stop do not crash.
- **`potato doctor`:** on a broken config it names the file and exits non-zero.
- **New tests fail today.** They fail on the current code; check this by stashing the source.
- **Suite:** `npm run lint` and `npm test`.
- **Reproduction:** re-run it. The trailing-comma case names the config. The `null` case does not crash.
- **Release:** version 0.6.4 with a changelog entry.
