# Audit: potato's reading of git no longer depends on the user's git settings

The `potato:reviewer` read `git diff 2caaffd23701` plus the untracked files. It found no blockers. It reported three should-fix findings and two nits. I fixed all three should-fix findings and one nit.

## Findings and what was done

1. **Should-fix: the new subdir test caught the missing pin only because of a setting in another file.**
   - The test got `diff.relative=true` only from `HOSTILE_GIT` in `tests/helpers.js`.
   - With that line removed, or on git older than 2.31, it passed with the bug back in.
   - **Fixed.** The fixture sets `git config diff.relative true` on its own repository, as the challenge plan asked.
   - **Checked:** with the pin removed and `diff.relative` taken out of `HOSTILE_GIT`, the test fails (`scratchpad\audit6.js`, part 1).
2. **Should-fix: `env()` in the helpers dropped or mangled git settings.**
   - It deleted every `GIT_CONFIG_*` key, including `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM` and `GIT_CONFIG_PARAMETERS`.
   - It collapsed a repeated key into its last value.
   - On a count with no keys, it produced a `GIT_CONFIG_KEY_n='undefined'` that breaks every git call. Hooks fail open, so a test asserting "no block" could then pass for the wrong reason.
   - **Fixed:**
     - Only `GIT_CONFIG_(COUNT|KEY_n|VALUE_n)` move.
     - The entries travel as an ordered list of pairs.
     - `gitConfig` accepts pairs or an object, and throws when a key or value is missing.
   - **Checked** through the real `hook()` (`audit6.js`, part 2): `GIT_CONFIG_GLOBAL` is kept, `x.y=a` and `x.y=b` both arrive, and a bare count throws a clear error.
3. **Should-fix: the CHANGELOG overstated the defect.**
   - The first edit to a clean tracked file outside the root was already seen, because the status row changes the fingerprint. Only a further edit to an already-modified file was missed.
   - **Fixed.** The 0.6.7 entry now says exactly that.
4. **Nit: `log.showSignature` was not in `HOSTILE_GIT`.**
   - **Added.** It costs nothing.
   - The `--no-show-signature` flag is still not pinned, because no fixture commit is signed.
   - The CHANGELOG's `diff.noprefix` claim rests on the pinned prefixes, which `diff.mnemonicPrefix` already exercises in the same code.
5. **Nit, left as is: `hooks/lib/loop.js:202`.** `git diff --cached --quiet` ignores changes staged outside the root under `diff.relative=true`. That makes the loop's commit step more conservative, not less.

## Verification

- `scratchpad\audit6.js` covers findings 1 and 2. Its probe hook was removed afterwards, and `git diff --stat` shows only the intended files.
- **`npm run lint`:** clean.
- **`npm test`:** 153 tests, 152 pass, 0 fail, 1 skipped (the existing skip). The whole suite runs under `HOSTILE_GIT`.
- **The reviewer independently confirmed:**
  - `-c diff.relative=false` overrides both `GIT_CONFIG_COUNT` and a repository-local setting.
  - A further edit to a tracked binary file still changes `trackedDiff`.
  - No other whole-repository diff misses the pin.
  - `color.ui=always` and `diff.external=echo` let no assertion pass falsely.
  - No check was weakened.

## Left for the next cycle

- **An invalid `POTATO_MODE` falls back to `gate` without a word** (`hooks/lib/runtime.js:258-259`). It is the same class as cycle 3's config fix, though undocumented. The fallback is `gate`, not `off`.
- **Session state across upgrades** (from audit 005). A resumed session can compare paths stored in the old form with the new form.
- **Non-ASCII paths are C-quoted** in `addedByKind --numstat`, the `notes.js` headers, `map.js` and `lintgaps.js`. Each reads git output without `-z`.
- **No test pins:** `--no-show-signature`, because that needs a signed commit; and the `--no-color` on the `rename-across-files` grader's grep, because it needs Python and a correct rename.
- **The plugin has no icon** (`claude plugin validate .` warns `ICON_MISSING`). That is a design asset for the human, not a loop task.
- **Still open from earlier cycles:**
  - a plain `mv` of an untracked file;
  - the sense hook ignoring `scan.error`;
  - a guard parse check on config and rules edits;
  - `potato check` dropping its count line when there is a rules error.
- **Not checked:** git older than 2.56, Linux and macOS, and textconv drivers set in `.gitattributes`.
