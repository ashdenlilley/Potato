# Build: potato's reading of git no longer depends on the user's git settings

## What changed

**Shipped code**

- **`hooks/lib/git.js`: new `trackedDiff(root)`.**
  - It is the whole-repository `git -c diff.relative=false diff --no-ext-diff HEAD`. `-c` overrides `~/.gitconfig` and `GIT_CONFIG_*`, and unlike `--no-relative` it works on any git version.
  - `fingerprint` and `baseline.js` `trackedPrint` both call it, so the two can no longer drift apart. This fixes the lead defect: under `diff.relative=true`, with potato in a subdirectory, an edit to a tracked file outside it did not change the fingerprint, and the gate reused a green run.
- **`committedSince`** passes `--no-show-signature`.
- **`hooks/lib/notes.js` `changedExpectations`** passes `--src-prefix=a/ --dst-prefix=b/`, as `rules.js` does.

**Evals (maintainer tooling)**

- `evals/lib.js`:
  - `addedSince` passes `--no-ext-diff`;
  - `diffSize` passes `--no-ext-diff --src-prefix=a/ --dst-prefix=b/`.
- `rename-across-files` greps with `--no-color`.
- `question-in-red-repo` reads `git status --porcelain -uall`.

**Tests**

- **`tests/helpers.js`:**
  - **`gitConfig(env, settings)`** appends `GIT_CONFIG_KEY_n`/`VALUE_n` after whatever an environment already holds.
  - **On load, every test process runs under `HOSTILE_GIT`**, with one comment per setting:
    - `diff.mnemonicPrefix=true`;
    - `diff.relative=true`;
    - `diff.external=echo`;
    - `color.ui=always`;
    - `status.showUntrackedFiles=no`;
    - `init.defaultBranch=trunk`.
  - **`env()`** renumbers a test's own `GIT_CONFIG_*` after the hostile set, so `loop.test.js`'s `commit.gpgsign=false` no longer replaces it.
- **`tests/rules.test.js:82`** uses `gitConfig` instead of overwriting the count.
- **`tests/evals.test.js`** loads `helpers.js` for its settings.
- **`tests/loop.test.js`:**
  - The dirty-tree test compares the branch before and after, instead of `main|master`.
  - Line 80 reads `git status --porcelain -uall`. Otherwise `status.showUntrackedFiles=no` would hide uncommitted notes.
- **New `tests/subdir.test.js` test, "an edit to a tracked file outside the root makes the gate run again, whatever diff.relative says".**
  - The check reads the tracked `../shared/x.js`.
  - After a green Stop, the file changes again to content that fails, and the gate must run and go red.
- **New `tests/evals.test.js` test, "what the graders read from git does not depend on the git settings of the machine".** It needs no Python:
  - `addedSince` sees an added line;
  - the `question-in-red-repo` grader passes an untouched fixture, and fails one with a new untracked file.

**Release 0.6.7.** Both manifests are bumped. The `CHANGELOG.md` entry leads with the `diff.relative` fix, and says the 0.6.6 claim was not true under that setting until now.

## Verification

- **Mutation checks** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate6.js` and `mutate6b.js`). Each flag was removed in turn, and the relevant test files were run with the hostile config.

  | Flag removed | Caught by |
  |---|---|
  | `-c diff.relative=false` (now in `trackedDiff`) | the new subdir test |
  | `notes.js` prefixes | the notes test in `gate-extras`, and the subdir "base already had" test |
  | `diffSize` prefixes | the graders test |
  | `diffSize` `--no-ext-diff` | the graders test |
  | `addedSince` `--no-ext-diff` | the new evals test |
  | `question-in-red-repo` `-uall` | the new evals test |

  - **The first run** missed four:
    - `baseline.js`'s own copy of the diff. Fixed by sharing `trackedDiff`, so one test pins both.
    - `addedSince` and `-uall`. Fixed by the new evals test, plus `status.showUntrackedFiles=no` in the hostile set.
    - `--no-show-signature`. Still unpinned; see below.
  - All sources were restored; `git diff --stat` shows only the intended files.
- **A test's own settings and the hostile set combine.** Under a `GIT_CONFIG_COUNT=1` extra like `loop.test.js`'s, git saw `diff.relative=true`, `status.showUntrackedFiles=no` and `commit.gpgsign=false` together (`scratchpad\envcheck.js`). That script mirrors `env()`'s logic rather than calling the unexported function.
- **`npm run lint`:** clean.
- **`npm test`:** 153 tests, 152 pass, 0 fail, 1 skipped (the existing skip). This ran entirely under the hostile config.

## Not pinned by a test

- **`--no-show-signature` on `committedSince`.** It needs a signed commit, and therefore a signing key, in the fixture. Without it the extra lines only sit in a lookup set, so the effect is harmless.
- **`rename-across-files` `--no-color`.** That grader runs Python, and no test grades a correct rename. Its effect was shown by the challenge's repro.
- **`HOSTILE_GIT` needs git 2.31 or later.** Older git ignores `GIT_CONFIG_COUNT`, so the suite would run under the machine's own settings, as it did before.
