# Build: a .potato/rules.json that cannot be read no longer passes as clean

## What changed

- **`hooks/lib/rules.js`:**
  - `loadRules` never throws, and it strips a leading byte-order mark.
  - It reports as `error` a file that is not an object with a `rules` array, and a JSON error, as before.
  - Per rule, it reports through the new `compileRule`:
    - a rule that is not an object;
    - a rule with no `pattern` string;
    - a regex that does not compile;
    - a pattern that matches the empty string.
  - A non-string `flags` is ignored instead of throwing.
  - Every rule that can run still does.
  - `main()` (the CI runner) prints any hits, then the error with "the rules above did not run", and exits 2.
- **`bin/potato`:**
  - `potato check` prints hits, then `fail()`s naming the error.
  - `potato rule add` reads the file through `loadRules` and refuses to write when it reports an error. This replaces its own parse and shape check. The message keeps "does not parse", which `tests/regressions.test.js:194` pins.
- **`hooks/potato-gate.js`:** a new `unreadRules()` runs after `gate()` for every result kind except `off`. If `loadRules` reports an error, it appends one line to the result's `systemMessage`, with the error and "those rules are not being checked here, and CI fails until the file is fixed". It does this once per session, recorded in `state.noted`. It never blocks. The loop's `afterGate` passes the message on.
- **Release 0.6.3:** `package.json`, `.claude-plugin/plugin.json` and `CHANGELOG.md`. The changelog says to re-run `potato init` for the vendored runner.

## Tests

- **`tests/rules.test.js`:**
  - `loadRules` on `null`, `{}`, `{"rule":[…]}`, `{"rules":{…}}` and a conflict marker: no throw, no rules, an error each time.
  - A mixed file (`null`, no pattern, `x*`, numeric flags, a good rule): the two usable rules load, and the three bad ones are named.
  - A file with a byte-order mark loads clean, and a missing file is no error.
  - The CI runner as a child process exits 2 on a conflict marker, on `{"rule":[…]}` and on one bad rule beside a good one, with no hits. A valid file still exits 0.
  - `potato check` fails naming the error, and `rule add` refuses and leaves the file as it was.
- **`tests/gate-extras.test.js`, end to end (SessionStart, edit, Stop):**
  - With `null` in gate mode, the gate does not crash, the message names the file, and the unit check still ran.
  - With `{"rule":[]}` in advise mode and a red check, the red result carries the message.
  - A second Stop after another edit does not repeat it.

## Verification

- **Old code:** with `hooks/lib/rules.js`, `hooks/potato-gate.js` and `bin/potato` stashed, all 4 new tests fail and the rest pass.
- **`npm run lint`:** clean.
- **`npm test`:**
  - 135 tests: 134 pass, 0 fail, 1 skipped (the existing skip).
  - One run in between failed `tests/regressions.test.js:182`, because the `rule add` message lost "does not parse". I restored that wording in the message; the test is unchanged.
- **The reproduction** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\broken-rules-repro.js`): the CI runner exits 2 on the conflict marker and on the bad regex. Before, it exited 0 on the conflict marker and 1 on the bad regex only because the good rule hit.

## Not done

- The per-edit check (`hooks/potato-sense.js`) still ignores `scan.error`. The agent gets the error at SessionStart through `hooks/lib/instructions.js:89`.
- A broken `.potato/config.json` gets the same silent treatment today (`hooks/lib/runtime.js:177`). It is left for a later cycle.
- The moved-file per-edit gap from cycle 1 is still open.
