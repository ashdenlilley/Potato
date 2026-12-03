# Audit: a .potato/config.json that cannot be used is said out loud

The `potato:reviewer` read `git diff a9e2095f3f68` plus the untracked notes.

## Findings and what was done

1. **Blocker: a single object under `checks` became a pin.**
   - The build wrapped one object under `checks` or `onEdit` into a list of one. Before this change, `detect.resolve` ignored a non-list `checks` and auto-detected. So the wrap quietly turned a typo into a pin that replaced the project's detected checks.
   - **Fixed.** Only `extraChecks` wraps, because it was always concatenated. Under `checks` and `onEdit`, a non-list is named (`"checks" is not a list of checks`), and auto-detection runs as before.
   - **Test:** `pinned` is false for a single-object `checks`.
2. **Blocker: a check entry with no `run` was dropped silently.**
   - `detect.resolve` filters out entries without a string `run`, so `{"checks":["npm test"]}` pinned an empty list. That meant no checks at all.
   - **Fixed.** Each such entry is named (`"checks" entry 1 has no "run" command`) and dropped.
   - **Test:** that message, plus `onEdit` with a nameless entry becoming `[]`.
3. **Blocker: list settings were not validated.**
   - `{"prose":{"files":null}}` or a number in `guard.protected` crashed or skipped hooks on every edit.
   - **Fixed.** `gate.nonCode`, `guard.allow`, `exclude`, `protected`, `tests` and `prose.files` must be lists of strings. One string is a list of one. Anything else is named, and the default is used.
   - **Tests:**
     - `"prose.files" is not a list`.
     - A string `guard.protected` is kept.
     - The PostToolUse sense hook runs on a README edit with `prose.files: null` without crashing.
4. **Blocker: the loop made its branch before noticing the broken settings.**
   - **Fixed.** `loop.start()` refuses first: "Fix it first: the loop runs unattended on these settings, its caps among them."
   - **Test:** the driver test now covers both paths:
     - Starting is refused: exit 1, same branch, no `loop.json`.
     - A loop already active ends with "Fix it, then start the loop again", spends $0 and makes no commits.
5. **Should-fix: two parts of the gate's message had no test.**
   - The config and rules messages appear together, and the `POTATO_MODE` suffix is added when the variable is set.
   - **Tested.** The test showed that no test could set `POTATO_MODE`: `tests/helpers.js` deleted it after applying the test's own env. The helper now drops the developer's own `CLAUDE_PROJECT_DIR` and `POTATO_MODE` first, then applies the test's values.

The CHANGELOG 0.6.4 entry now matches:
- `extraChecks` wraps; a lone object under `checks` is named, not pinned.
- Entries with no `run` and list settings are covered.
- The loop refuses to start.

## Verification

- **Mutation checks:** each fix was reverted in turn, and the matching test failed. All 8 were caught:
  - the `extraChecks`-only wrap;
  - the entry report;
  - the string wrap;
  - the list validation;
  - `checks` skipping validation;
  - the `POTATO_MODE` suffix;
  - the refusal in `loop.start`;
  - the stop in `driveLocked`.

  The sources were restored and checked.
- **`npm run lint`:** clean.
- **`npm test`:** 141 tests, 140 pass, 0 fail, 1 skipped (the existing skip).

## Left for the next cycle

- **The per-edit check (`potato-sense.js`):** moved files, and a `scan.error` from a broken rules file.
- **A plain `mv` of an untracked file** in the CI runner's rename handling.
- **A guard parse check on edits** to `.potato/config.json` and `rules.json`. It would stop the agent's own typo at the edit.
- **An invalid `POTATO_MODE`** still falls back to `gate` silently.
- **`potato check`** drops its violation count line when there is also a rules error.
- **The CI runner's own read of `config.json`.** A parse failure drops `allow` and `exclude`, which fails closed.
