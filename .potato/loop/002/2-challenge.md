# Challenge: a broken .potato/rules.json turns the rules off and CI still passes

The potato:adversary subagent reproduced every silent pass the note describes and could not refute it:

- The CI runner exits 0 on a merge-conflict marker, a bad regex with no hit, an empty file, bad flags and a BOM.
- `potato check` exits 0.
- The Stop gate emits a green `systemMessage` that says nothing about the rules.

The plan survives with four changes.

## Objections

1. **Is it real?** Not refuted. The adversary reproduced all four passes (`hooks/lib/rules.js` `main()`, `bin/potato:186-193`, `hooks/potato-gate.js:115-120`, `hooks/potato-sense.js:31`). The proposed tests would fail today.
2. **The human already sees it somewhere.** **Held as a correction.** `potato status` (`bin/potato:104` through `hooks/lib/instructions.js:89`) prints `Rules: …`. It does so only on demand, though: `potato doctor`, the status line and the band say nothing, and neither CI nor the gate does. The note's "the only place is SessionStart context" is wrong; the problem stands.
3. **Shape errors are a nearby, worse gap.** **Held; folded in.** `loadRules` (`hooks/lib/rules.js:114-131`) reports only JSON and regex errors:
   - `{}`, `[]` and `{"rules": {…}}`, or a typo such as `{"rule": […]}`, give 0 rules with `error: null`. The proposed exit 2 would not catch them.
   - `null` and `{"rules": [null]}` make `loadRules` throw, which crashes SessionStart and the whole Stop gate ("its checks did not run"), so lint, types and tests are skipped too.
   - A missing or empty `pattern` builds a regex that matches every line. That fails closed but noisily.
   - `potato rule add` already validates the shape (`bin/potato:226-233`); `loadRules` does not.
   - Compatibility: every version of `init` wrote `{ "rules": [] }`, unknown fields still load, and this repository has no `rules.json`. Exit 2 breaks nobody.
   - A leading BOM: strip it, so a file written by a Windows tool is not an error.
4. **The gate note is lost on every non-green path.** **Held.** Notes reach the human only through the green return (`hooks/potato-gate.js:383-385`). The advise-red, released and red-block returns drop them, and on green it would repeat every Stop. The gate already shows notes once per session through `state.noted` (`hooks/potato-gate.js:368-373`). Not blocking is right: the file is protected (`hooks/lib/runtime.js:65`, `hooks/potato-guard.js:165-180`).
5. **A higher fix: make `loadRules` total and shared.** **Held.** One function that never throws, reports every shape problem, and is used by `cmdRule` instead of its duplicate check. It runs in CI too, because `rules.js` is the vendored runner. A guard check on agent edits to `rules.json` is a possible complement, but it is skipped: the realistic causes (merge conflicts, hand edits) never pass through the guard.
6. **Rollout.** **Held.** `.potato/check.js` is refreshed only by `potato init` (`bin/potato:207-211`). The changelog must say so.

## The plan that survives

1. **`hooks/lib/rules.js` `loadRules`:**
   - Never throws.
   - Strips a leading BOM.
   - Reports as `error`, naming `.potato/rules.json`:
     - a JSON error;
     - a file that is not an object with a `rules` array;
     - a rule that is not an object;
     - a rule whose `pattern` is missing or not a string;
     - a regex that does not compile;
     - a pattern that matches the empty string.
   - Keeps every good rule, as the existing test requires.
   - Missing file (ENOENT) is still not an error.
2. **`main()` (CI runner):** after printing any hits, when `res.error` is set, print it with "its rules did not run" and exit 2.
3. **`bin/potato` `cmdCheck`:** the same: print hits, then `fail()` naming the error. `cmdRule` loads the rules through `loadRules` and refuses to write when it reports an error, instead of keeping its own shape check. Its duplicated message goes; the behaviour stays (`tests/regressions.test.js:192` holds the empty-pattern refusal).
4. **`hooks/potato-gate.js`:** when `scan.error` is set, the gate tells the human once per session (`state.noted`), attached to the result whatever its kind: green, advise, released or red. It does not block.
5. **CHANGELOG 0.6.3**, with a version bump in `package.json` and `.claude-plugin/plugin.json`. Re-running `potato init` refreshes the vendored runner.

Skipped: the per-edit check (the agent gets the error at SessionStart), a guard check on `rules.json` edits, and the same treatment for a broken `config.json`. That last one would follow the same pattern and is left for a later cycle.

## Verification

- **`tests/rules.test.js`:**
  - `loadRules` on `null`, `{}`, `{"rules":[null]}`, a rule with no `pattern`, an empty-matching pattern and a BOM file: none throws. The BOM file is clean. Each of the others reports an error, and the good rules survive.
  - The CI runner as a child process exits 2 on a conflict-marker file and on `{"rule":[…]}` with no hits. A valid file with no hits still exits 0.
- **`potato check` end to end:** a broken file makes it exit non-zero and name `.potato/rules.json`.
- **The gate end to end** (SessionStart, an edit, Stop) on a broken `rules.json`:
  - The `systemMessage` names `.potato/rules.json`, and the gate does not crash on `null`.
  - A second Stop does not repeat the message.
  - The advise-red result also carries it.
- **Release checks:** `npm run lint` and `npm test`.
- **The reproduction script:** re-run; the CI runner exits 2.
