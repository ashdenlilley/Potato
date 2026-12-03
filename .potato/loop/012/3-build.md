# Build: the vendored runner carries its release, and an older copy is named to the human

## What changed

- **`hooks/lib/rules.js`** (the vendored runner; still built-ins only)
  - `const RUNNER = '0.6.13'`: the release this runner shipped in.
  - `runnerVersion(text)` reads `RUNNER = '<x.y.z>'` out of a runner's text. Either quote is accepted, so a formatter that swaps quotes changes nothing. It returns null for a copy from before the marker.
  - `compareRunners(a, b)`: an unmarked copy is older than any marked one.
  - `staleRunner(root)`: `{ have, want, message }` only when `.potato/check.js` exists and is **older** than this runner. A newer copy, the same release reformatted, or no copy at all gives null.
    - The message is worded for the human: "…For the human: run `potato init` and commit .potato/check.js to bring CI up to date."
  - The unused `VERSION = 2` is left as it is.
- **`bin/potato`**
  - **`init`** never downgrades. When the existing `check.js` carries a newer release, it keeps it and prints "Kept .potato/check.js: it is the rule runner from potato X, newer than this plugin's Y. Update the plugin instead." Otherwise it rewrites on any difference, as before. That still lets `init` repair a hand-edited copy of the same release.
  - **`doctor`** prints `gap: <message>` before the checks run, so it shows even when no checks are detected. It does not fail doctor.
- **`hooks/potato-gate.js`:** `unreadConfig` adds the message to its once-per-session `said` list, keyed `runner <have> <want>`. It goes to the human's systemMessage only, never into the block reason, and never blocks. The comment above it now covers the runner too.
- **Tests**
  - **`tests/release.test.js`:** `rules.RUNNER` equals `package.json`'s version, so every release bumps the marker with the manifests.
  - **`tests/cli.test.js`,** a new test, "init and doctor: an older vendored runner is named and refreshed; a newer or reformatted one is never downgraded":
    - fresh `init`: no stale line;
    - an unmarked copy: `doctor` exits 0 with "from a potato from before 0.6.13; this plugin's is <version> … run `potato init`";
    - a `0.0.1` copy with CRLF: named, then `init` rewrites it, then no line;
    - a `999.0.0` copy with other text: no line, `init` prints "Kept …" and leaves the file byte for byte;
    - the current release with double quotes and CRLF: no line.
  - **`tests/gate-extras.test.js`,** a new test, "gate: an older vendored runner is told to the human once per session…":
    - an unmarked copy: the first Stop's systemMessage has the message, and the block reason does not mention it;
    - the second Stop has no message;
    - mode `off` gives no output;
    - no `check.js`: no message.
  - Each fixture strips `\r` before editing the source, and asserts that it really is unmarked. On this host `hooks/lib/rules.js` is checked out with CRLF, and `.` does not match `\r`. My first fixture was vacuous for exactly that reason, and the gate test failed, which caught it.
- **Release:** 0.6.13 in `package.json` and `.claude-plugin/plugin.json`, with a CHANGELOG entry.

## Verified

- **Old code:** with `hooks/lib/rules.js`, `bin/potato` and `hooks/potato-gate.js` from `HEAD`, all three tests fail: release, CLI and gate.
- **Mutation** (`C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate12.js`): all caught, and the sources were restored each time.
  - comparison in the wrong direction: 2 tests fail;
  - the marker ignored, so any copy counts as older: 1 fails;
  - `init` overwrites a newer copy: 1 fails;
  - no "once" key: 1 fails;
  - a missing `check.js` reported: 1 fails.
- **`npm run lint`:** clean.
- **`tests/release.test.js`, `tests/cli.test.js` and `tests/gate-extras.test.js`:** 23 of 23 pass.
- **`tests/features.test.js`, `tests/rules.test.js`, `tests/regressions.test.js` and `tests/settings.test.js`:** 64 pass, 1 skipped (the existing skip). These include "the vendored runner uses only Node built-ins".
- **The full suite** is left to the gate.

## Not done or not verified

- **The negative cases pass on the old code by construction:** no copy, mode `off`, a newer copy, a reformatted copy. They are held by the mutations above.
- **`potato status` does not show the stale runner.** `doctor` and the gate cover the human.
- **A copy vendored from a pre-release built from `main` between releases carries that release's marker.** That is accepted.
- **Not run:** Linux and macOS.
