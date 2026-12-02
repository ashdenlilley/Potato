# Build: a .potato/config.json that cannot be used is said out loud

## What changed

**`hooks/lib/runtime.js` `loadConfig`.** It never throws. It reads the file through `rules.parseRules`, so a byte-order mark is dropped. `rules.js` imports only built-ins, so there is no require cycle. Each problem falls back to the default for that part only, and all of them are joined into `cfg.error` as `.potato/config.json: <problem>; <problem>`:

| Problem | Message |
|---|---|
| The file cannot be read (any error but ENOENT) | `cannot be read (EISDIR)` |
| The text does not parse | `is not valid JSON (…)` |
| The top level is not a plain object | `is not a JSON object` (all defaults) |
| A section (`gate`, `ratchet`, `guard`, `prose`, `review`, `report`, `shrink`, `map`, `loop`) is not a plain object | `"gate" is not an object` |
| `mode` is not one of `off`, `advise`, `gate`, `strict` | `"mode" "strcit" is not one of …` |
| `checks`, `extraChecks` or `onEdit` is something other than a list, `null` or one check object | `"checks" is not a list of checks` |

A single check object becomes a list of one, as `concat` already treated it. The valid parts of the file still apply.

**`hooks/potato-gate.js`.** `unreadRules()` became `unreadConfig()`. It covers `cfg.error` and the rules error, each once per session (`state.noted`), on any result except `off`, and never blocks. The config message is: `potato: <error>. Until it is fixed, potato uses its defaults for those settings.` It adds "(the mode comes from POTATO_MODE, not the file)" when that variable is set.

**`bin/potato` `cmdDoctor`.** It prints `cfg.error` to stderr before anything else, including before the "no checks detected" failure. When the checks then run green, it exits 1 with "these checks ran green on potato's defaults, not on the project's settings". `reuse.record` still runs before that, on the same plan the gate builds.

**`hooks/lib/loop.js` `driveLocked`.** At the top of each round, before a session is started, a `cfg.error` ends the loop with the error and "Fix it, then start the loop again". `potato loop run` starts a new loop rather than resuming an ended one, so the message does not say "resume".

**Release 0.6.4.** `package.json`, `.claude-plugin/plugin.json` and `CHANGELOG.md`.

## Tests

`tests/settings.test.js`, three tests:

- **`loadConfig`:**
  - The shapes `null`, `[]`, `"x"`, a trailing comma, `{"gate":"x"}`, `{"mode":"strcit"}` and `{"checks":"npm test"}` each name the problem and fall back to the defaults.
  - A partly bad file keeps `strict` and `loop.maxCost`.
  - A single-object `extraChecks` is a list of one with no error.
  - A BOM file loads `strict`.
  - A directory gives `cannot be read (EISDIR)`. No file gives no error.
- **Gate, end to end:**
  - A strict config with a failing check and a trailing comma: the Stop message names `.potato/config.json` and the fallback, once per session.
  - `null`: neither SessionStart nor Stop crashes, and the message names the problem.
- **Doctor:** a broken config with an auto-detected green `npm test`. Doctor exits non-zero, prints the error first, and says the checks ran on defaults. Today it says "All green".

`tests/loop.test.js`, one test:

- **The driver:** with a committed `config.json` that has a trailing comma, it ends the loop with the error, starts no session, and spends $0.
- It runs the driver through `spawnSync` with a 60-second timeout, because the old driver runs uncapped and never ends. A `node:test` timeout cannot interrupt `spawnSync`.

## Verification

- **On the old code** (source stashed):
  - The three settings tests fail.
  - With only `hooks/lib/loop.js` reverted, the driver test fails after 60 seconds instead of hanging.
  - A first attempt that ran it without the child timeout hung, and I stopped it. I restored the stash by hand and checked, with a process listing, that no driver was left running.
- **`npm run lint`:** clean.
- **`npm test`:** 141 tests, 140 pass, 0 fail, 1 skipped (the existing skip).
- **The reproduction** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\config-repro.js`):
  - **Trailing comma:** the Stop message now names the config, and doctor names it first.
  - **`null`:** SessionStart, Stop and doctor no longer crash. Each names the problem.
  - **The valid config:** unchanged; it blocks red.

## Not done

- **A guard parse check on edits to `.potato/config.json` and `rules.json`.** It would stop a typo the agent writes, but not a hand edit.
- **A SessionStart message to the human.** Nobody has confirmed that Claude Code shows it.
- **An invalid `POTATO_MODE`.** It still falls back to `gate` silently, through `rt.defaultMode`.
- **The CI runner's own read of `config.json`.** A parse failure there drops `allow` and `exclude`, which fails closed.
