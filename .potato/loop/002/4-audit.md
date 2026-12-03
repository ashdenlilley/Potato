# Audit: a .potato/rules.json that cannot be read no longer passes as clean

The potato:reviewer subagent reviewed `git diff d85d71638baa` with the cycle notes. It found no blockers and confirmed the core change:

- `loadRules` does not throw on anything it tried.
- The CI runner exits 2, and `potato check` fails.
- Red, advise-red and clean results carry the gate's message.
- `unreadRules` reloads state after `gate()` saves, so it clobbers nothing.
- The loop's `afterGate` passes the message on.

It reported six issues that should be fixed. I fixed all six, each with a test, and then checked every test against its own defect (below).

## Findings and what was done

1. **A byte-order mark makes `rule add` look like weakening, and strict mode blocks on it.**
   - Cause: `rulesOnlyAdded` (`hooks/potato-gate.js:58-60`) parsed the raw text with `JSON.parse`, so a BOM base file failed to parse and the change counted as "check config changed". Before this cycle, `rule add` refused BOM files, so this path did not exist.
   - Fixed: `hooks/lib/rules.js` exports `parseRules(text)`, the one reader that drops a BOM. `loadRules`, `rulesOnlyAdded` (both sides) and `cmdRule` use it.
   - Test: in strict mode, `rule add` on a BOM file, then Stop: the gate does not block and does not report changed config.
2. **A `paths` or `except` that is not an array still switched a rule off silently.**
   - Fixed: `compileRule` reports `"paths" is not a list of globs` (or `"except"`).
   - Test: the case is added to the `loadRules` shape test.
3. **No test covered hits and a rules error together.**
   - Test: the CI runner gets a hitting rule beside a broken one, and must exit 2 with both the hit and "did not run" on stderr.
4. **"Once per session" failed with no SessionStart, and the `off` skip was untested.**
   - Fixed: `unreadRules` now starts a state the same way `gate()` does (`mode`, `prompts`, `blocks`) when none exists, so the noted error is recorded.
   - Tests: three Stops with no SessionStart give the message once. Mode `off` prints nothing.
5. **`potato rule list` refused whenever any rule was bad.**
   - Fixed: `list` prints the rules that load, then fails naming the ones that do not. Only `add` refuses to write.
   - Tests: `list` on a partly bad file shows the good rule, prints the error and exits non-zero. `rule add` on a BOM file succeeds, and the result loads.
6. **The empty-match message was wrong for anchored patterns (`^$` flags only blank lines).**
   - Fixed: it now reads "matches the empty string, so it would flag lines with nothing wrong on them". Such rules stay refused, as `rule add` already refused them.

The changelog entry now lists `paths`/`except`, the BOM at the gate, and `rule list`.

## Verification

- **Mutation check** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate.js`): each of the six defects was put back in turn and the matching test file run. All six were caught, and the sources were restored (`git diff --stat` unchanged).
- **`npm run lint`**: clean.
- **`npm test`**: 137 tests, 136 pass, 0 fail, 1 skipped (the existing skip).
- **Reproduction script**: the CI runner exits 2 for both the conflict marker and the bad regex.

## Left for a later cycle

- **A broken `.potato/config.json` is still silent.** `hooks/lib/runtime.js:177` falls back to defaults, and only the agent hears about it, through `hooks/lib/instructions.js:88`. The same pattern as this cycle would fix it.
- **The per-edit check ignores `scan.error`.** That is `hooks/potato-sense.js:31`. The agent hears it at SessionStart, and the human hears it at the gate.
- **Per-edit checks on a `git mv`'d file still read its old lines as new.** This gap was left by cycle 1.
- **`potato check` drops its "N violation(s)" line when there is also a rules error.** This is cosmetic, and the hits are still printed.
- **Not checked:**
  - the loop path end to end (traced by reading only);
  - `potato prose`, `claude plugin validate .` and `claude plugin test .`;
  - a real Windows-editor BOM (simulated with U+FEFF).
