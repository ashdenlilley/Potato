# Audit: the vendored runner carries its release, and an older copy is named to the human

The `potato:reviewer` read `git diff 61c796dbf467` plus the untracked files. It found no blockers and three should-fix items. All three are fixed.

## Findings and what was done

1. **Should-fix: every release would have marked users' copies as older, even when the runner did not change.**
   - The release test held `RUNNER` equal to the package version, so a release that touched only the gate or the CLI would still tell every user's human "CI checks rules differently from the hooks". That would be false, and it would teach people to ignore the message.
   - **Fixed:**
     - `RUNNER` now means "the release this runner's code last changed in".
     - A new release test, "the runner marker moves exactly when the runner does, and reads back as itself", pins `RUNNER_CODE = { version, sha256 }`. The hash is of `hooks/lib/rules.js` without its `RUNNER` line, read with LF endings.
     - When the runner changes, the test fails and says what to do: set `RUNNER` to the release being made, then update the pinned version and hash, which it prints.
     - It also holds `RUNNER` at or below the package version, never ahead.
   - The CLI test now takes the expected version from `rules.RUNNER`, not `package.json`. The CHANGELOG and the comment on `RUNNER` say what it means now.
   - Editing that comment changed the hash, and the new test failed until I updated it. That is the mechanism working.
2. **Should-fix: nothing checked that the marker can be read back.**
   - A pre-release such as `'0.7.0-beta.1'` would make the plugin's own runner read as unmarked. `doctor` would then say to run `init`, and `init` would refuse, because the plugin's runner would read as older than the copy. The human could never clear the message.
   - **Fixed:** the same release test asserts that `runnerVersion(rules.js)` gives back `RUNNER` exactly. A pre-release suffix, or another `RUNNER = '…'` earlier in the file, fails it.
3. **Should-fix: "never handed to the model" could not fail.** The Stop it checked was green, with no `reason`.
   - **Fixed:** the gate test adds a red Stop (`FAIL`) with an unmarked copy. It must be a block, the human's systemMessage must carry the message, and the `reason` the model reads must mention neither `check.js` nor `potato init`.

## Verification

- **Mutation** (`C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate12b.js`): all caught, and the sources were restored.
  - a runner comment changed with no bump: the release test fails;
  - `RUNNER` bumped with no code change: release and CLI fail;
  - `RUNNER` as `0.6.13-beta.1`: release, CLI and gate fail;
  - `runnerVersion` unable to read the marker: release and CLI fail;
  - the message appended to the block `reason`: the gate test fails.
- **The build's 5 mutations** (`mutate12.js`) cover the same code, which this phase did not change, apart from a comment.
- **`npm run lint`:** clean.
- **`tests/release.test.js`, `tests/cli.test.js`, `tests/gate-extras.test.js`, `tests/features.test.js` and `tests/rules.test.js`:** 55 of 55 pass.
- **The full suite** is left to the gate.

**The reviewer also found clean:**
- `runnerVersion` matches only the const in the current file, and the runner at `61c796d` has no `RUNNER` at all.
- The comparison is numeric, so 0.6.13 sorts above 0.6.9.
- The gate's read is about 17 kB per Stop and fails open.
- `loop.afterGate` keeps the message in `systemMessage` only.
- `init` still repairs a reformatted copy of the same release.

## Left for the next cycle

- **The `doctor` gap line reaches agents that run `doctor`,** and nothing stops an agent running `potato init`. The wording addresses the human, and `check.js` is protected, so the Stop gate reports the change. A guard on `potato init` from the shell may be worth its own cycle.
- **`potato status` does not show a stale runner.**
- **The notebook reader** (`hooks/potato-guard.js:46`) still uses a bare `JSON.parse`.
- **`git.git` and `showAll` read a failed call as empty output.**
- **Still open from earlier cycles:**
  - a plain `mv` in `potato size` and `potato check`;
  - moves past `diff.renameLimit`;
  - the temporary index can leak when a hook is killed;
  - the per-edit hook compares file-name case exactly on Windows;
  - an invalid `POTATO_MODE` falls back without a word;
  - the sense hook ignores `scan.error`;
  - the `potato check` count line.
- **Not checked:** `claude plugin validate .`, `claude plugin test .`, Linux and macOS.
