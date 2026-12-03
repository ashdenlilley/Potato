# Audit: one BOM-tolerant JSON reader for what people and editors write

The `potato:reviewer` read `git diff 3df284f348e8` plus the untracked files. It reported no blockers and one should-fix, which is fixed.

## Findings and what was done

1. **Should-fix: the CHANGELOG did not tell users to refresh their vendored runner** (`CHANGELOG.md:9`).
   - `.potato/check.js` is a copy that `potato init` makes (`bin/potato:209-214`), and nothing refreshes it. A project set up before 0.6.12 keeps the bare `JSON.parse` in CI until `init` runs again.
   - Earlier entries that changed the runner say so (`CHANGELOG.md:71`, `:112`, `:116`).
   - **Fixed:** the entry now ends "Re-run `potato init` to refresh a vendored `.potato/check.js`."
   - **Left for later:** the reviewer suggests the higher-layer fix, that `doctor` or SessionStart compare `.potato/check.js` with `hooks/lib/rules.js` and say when it is stale, so that this prose line is no longer needed. That is a feature for its own cycle.

**Checked and clean by the reviewer:**
- **No require cycle.** `rules.js` still imports only `fs`, `path` and `child_process`, and `tests/features.test.js:267` passes.
- **`parseRules` is the same function,** so its callers (`bin/potato:238`, `runtime.js:190`, `potato-gate.js:59-60`) are unchanged.
- **No other reader of `package.json`.** The TOML and requirements parsers already strip the mark through `.trim()`, which it confirmed with marked and unmarked texts.
- **Every new test fails on the old code,** from a copy of the tree with the base `rules.js`, `deps.js` and `detect.js`. The Stop-gate part and the "npm drops the mark" part each fail on their own. The latter fails as a real strict-mode block, because `config({ mode: 'strict' })` becomes the session mode at start.
- **One sub-assertion cannot fail on the old code:** "the mark alone adds nothing" (old: `[a]` → `[]`). It stays as a guard against a future regression.
- **The CHANGELOG's detection claim** was confirmed (`C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\rv-detect.js`).
- **Checks it ran:**
  - `npm test`: 166 of 167 pass, 1 skipped (the existing Windows skip at `regressions.test.js:214`);
  - `npm run lint`: clean;
  - `potato prose`: clean;
  - both version files say 0.6.12.

## Verification

- The build's mutations (`C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate11.js`) were all caught: 1, 1, 1 and 6 failures.
- The fix in this phase is a CHANGELOG line only, so no code was re-run for it.

## Left for the next cycle

- **A stale vendored runner is never noticed.** `potato doctor` or SessionStart could compare `.potato/check.js` with the plugin's `hooks/lib/rules.js` and say when CI runs an older copy. Several releases, cycles 7, 9 and 11 among them, changed what the runner does.
- **The notebook reader** (`hooks/potato-guard.js:46`) still uses a bare `JSON.parse`. On a BOM'd `.ipynb`, a suppression added with NotebookEdit passes the guard. That the Stop gate catches it is inferred, not run.
- **`git.git` and `showAll` read a failed call as empty output,** so a note can go silent instead of saying it did not run.
- **Still open from earlier cycles:**
  - a plain `mv` in `potato size` and `potato check`;
  - moves past `diff.renameLimit`;
  - the temporary index can leak when a hook is killed;
  - the per-edit hook compares file-name case exactly on Windows;
  - an invalid `POTATO_MODE` falls back without a word;
  - the sense hook ignores `scan.error`;
  - the `potato check` count line.
- **Not checked:** `claude plugin validate .`, `claude plugin test .`, Linux and macOS.
