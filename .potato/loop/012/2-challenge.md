# Challenge: CI keeps running an old copy of the rule runner, and nothing says so

The `potato:adversary` confirmed the gap. It refuted the staleness test, and that changes the design. The cycle goes ahead with a one-directional version marker in place of a text comparison.

## Objections

1. **The gap is real. Held, in the note's favour.**
   - Nothing but `init` compares `check.js` with the plugin's runner.
   - `init` writes `config.json` and `rules.json` only when they are missing (`bin/potato:203`), so "run `potato init`" has no other side effect.
   - `findRoot` makes `init`, `doctor` and the gate all look at the same `<root>/.potato/check.js`, a subdirectory layout included.
   - Reading two files of about 17 kB per Stop costs nothing worth measuring.
   - The runner history is cycles 1, 2, 5, 7, 10 and 11. The cycle 11 audit's "7, 9 and 11" was wrong about 9.
2. **"Text differs" has no direction. Held: this refutes the design as written.**
   - On a team with mixed plugin versions, the teammate on the older plugin would be told every session to run `init`. Doing so downgrades CI and brings back fixed fail-opens. The teammate on the newer plugin is then told the same, and the file goes back and forth between commits.
   - `init` itself has the same flaw today. Run on an older plugin, it silently overwrites a newer `check.js` (`bin/potato:211`).
   - The runner already has an unused `VERSION = 2` (`hooks/lib/rules.js:11`). Nothing reads it, and it has not changed since before the loop.
   - Release discipline exists already: `tests/release.test.js` holds `package.json` and `plugin.json` equal.
3. **Formatting and pinning would be flagged forever. Held.** A repo-wide `prettier --write .` changes the text of `check.js`. A text check flags it every session, and `init` would undo the formatting. A version marker survives formatting, because a formatter keeps a string literal's value.
4. **The `doctor` line reaches the model. Held.**
   - Agents run `doctor` to check their work (`bin/potato:137-138`), and nothing stops an agent from running `potato init`.
   - The wording must address the human: update the plugin, or run `potato init` and commit, as the human's decision.
   - `doctor` exits early when no checks are detected (`bin/potato:116`). The line has to come before that, or be accepted as missing in that case.
5. **"Differs" is not `init`'s definition once CRLF is normalised. Held.** That is moot once the check compares markers, not text. `init` keeps its raw-text rewrite, but only towards a newer marker; see the plan.
6. **The CRLF fixture is a trap on this host. Held.** `hooks/lib/rules.js` is checked out with CRLF here (`i/lf w/crlf`). With a marker comparison, line endings stop mattering. Any fixture still built from the source must strip `\r` first.
7. **The negative tests cannot fail on the old code. Held.** "No line after `init`", "no `check.js`" and "mode `off`" pass on the old code by construction. Their worth comes from mutations, and the build note will say so.
8. **The value is real but modest for a single-version user. Held.** It replaces four CHANGELOG reminders with a check, and it stops `init` from downgrading CI.

## The plan that survives

- **The marker.**
  - `hooks/lib/rules.js` gains `const RUNNER = '<package version>';`, exported.
  - `tests/release.test.js` holds it equal to `package.json`'s version, so every release bumps it with the other two.
  - The unused `VERSION = 2` stays: dropping an export is out of scope.
- **One function** in `hooks/lib/rules.js`, the vendored runner, built-ins only: `runnerAge(text)` reads the `RUNNER` literal out of a runner's text.
  - A copy with no marker counts as older than any marked one. Every copy in use today has none.
  - **Stale** means: `check.js` exists, its text differs from the plugin's, and its marker is older. A newer marker, or the same marker with different text (formatting, a deliberate pin), is never reported.
- **`potato init`:** rewrites `check.js` only when it is missing or older. When the existing copy is newer, it leaves it alone and says why: "comes from a newer potato (X); update the plugin instead". That stops `init` downgrading CI.
- **`potato doctor`:** a `gap:` line before the checks run: ".potato/check.js is the rule runner from potato X (or 'before 0.6.13'); this plugin's is Y. CI checks rules differently from the hooks until someone runs `potato init` and commits it." Not a failure.
- **The Stop gate:** the same message, once per session, to the human only, through `unreadConfig`'s `said` mechanism, keyed on the two versions. It never blocks.
- **Tests:**
  - **`tests/release.test.js`:** `RUNNER` equals the package version.
  - **`tests/cli.test.js`:**
    - after `init`, `doctor` has no stale line;
    - a `check.js` with no marker is reported by `doctor`, and `init` refreshes it;
    - a `check.js` marked `999.0.0` with other text is not reported, and `init` leaves it as it is and says so;
    - the same marker with reformatted text is not reported.
  - **`tests/gate-extras.test.js`:**
    - with an unmarked `check.js`, the first Stop's systemMessage names `.potato/check.js` and `potato init`;
    - the second Stop does not;
    - mode `off` says nothing;
    - no `check.js` says nothing.
- **On the old code:** the positive cases must fail (no line, no message, `init` downgrades). The negative cases rest on mutations.
- **Mutation:**
  - compare markers in the wrong direction;
  - ignore the marker and compare text only;
  - let `init` overwrite a newer copy;
  - drop the "once" key;
  - report when `check.js` is missing.
- **Release:** 0.6.13 with a CHANGELOG entry. `RUNNER` is set to `'0.6.13'`.
