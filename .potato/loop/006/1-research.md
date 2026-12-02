# Research: potato reads git output under the user's own git config, and two common settings break it

## The problem

Every git call potato makes inherits the user's `~/.gitconfig`. Most calls already pin what they parse: `-z`, `--no-color`, `--no-ext-diff`, explicit `--src-prefix=a/ --dst-prefix=b/` in `hooks/lib/rules.js`, and `-M` and `--relative` set explicitly. Two parsers do not pin the header prefix, and one test assumes git's default branch name.

To find out where this breaks, I ran the whole suite once per common setting. Each setting was injected into every git call through `GIT_CONFIG_COUNT`/`KEY`/`VALUE`, using `C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\gitconfigs.js`. The results:

| Setting | Failures |
|---|---|
| `color.ui=always` | 0 |
| `log.showSignature=true` | 0 |
| `core.quotepath=false` | 0 |
| `status.showUntrackedFiles=no` | 0 |
| `diff.renames=copies` | 0 |
| `core.autocrlf=true` | 0 |
| `status.renames=false` | 0 |
| `diff.mnemonicPrefix=true` | 3 tests |
| `diff.noprefix=true` | 1 test |
| `init.defaultBranch=trunk` | 1 test |

The three under `diff.mnemonicPrefix=true`:
- "graders accept a correct solution and reject the lazy one" (`tests/evals.test.js:46`);
- "notes: changed expectations … are mentioned to the human once" (`tests/gate-extras.test.js`);
- "subdir: what the base already had is not new …" (`tests/subdir.test.js`).

The one under `diff.noprefix=true` is the same graders test. The one under `init.defaultBranch=trunk` is "loop: it will not start on a dirty tree …" (`tests/loop.test.js:132`).

`diff.noprefix` and `diff.mnemonicPrefix` are common settings among people who read diffs in a terminal. What each failure means:

1. **The eval graders misjudge the agent's work.**
   - `evals/lib.js:73-74` (`diffSize`) finds each file's added lines by matching `^\+\+\+ b\/(.*)$`.
   - Under `diff.noprefix` the header is `+++ path`, and under `diff.mnemonicPrefix` it is `+++ w/path` or `+++ i/path`. So `file` stays `null`, and no added line is counted as source or test.
   - Graders that judge "the lazy one" by size pass or fail for the wrong reason.
   - The result files in `evals/results/` are potato's published evidence that it works. A maintainer with either setting records wrong numbers, and the suite, and therefore the gate, is red for them.
2. **The Stop gate's note names the wrong file.**
   - `hooks/lib/notes.js:32-33` strips only `b/`. Under `diff.mnemonicPrefix` the human reads "assertions changed or removed in existing tests: w/tests/b.test.js".
   - It is wrong evidence, not a missed check.
3. **The loop test assumes `main|master`.** `tests/loop.test.js:136` fails for a contributor whose `init.defaultBranch` is anything else, so `npm test` is red on a correct tree.

None of the three is caught today, because the suite runs under whatever config the machine has.

## Evidence

- `evals/lib.js:73-76`: the diff runs without explicit prefixes, and the header regex expects `b/`.
- `hooks/lib/notes.js:32-33`: the same in `changedExpectations`.
- `hooks/lib/rules.js:236-237`: the explicit prefixes are already the pattern in this codebase, in the CI runner.
- `tests/loop.test.js:136`: `assert.match(sh(p.dir, 'git', ['branch', '--show-current']), /^(main|master)\n/)`.
- The sweep results above, from `gitconfigs.js`.

## The change

1. **`evals/lib.js` `diffSize`** passes `--no-ext-diff --src-prefix=a/ --dst-prefix=b/`, as `rules.js` does.
2. **`hooks/lib/notes.js` `changedExpectations`** passes the same.
3. **`tests/loop.test.js:136`** asserts that the branch did not change: it reads the branch before the refused start and compares the two. It no longer assumes a name.
4. **The suite runs under a hostile git config**, so this class cannot come back unseen. This is the layer 2 fix; the three edits above are the instances.
   - `tests/helpers.js` sets, on load, `GIT_CONFIG_COUNT`/`KEY_n`/`VALUE_n` in `process.env` for:
     - `diff.mnemonicPrefix=true`, which breaks any parser that expects `b/`;
     - `color.ui=always`, which breaks any parser that reads colored output;
     - `status.showUntrackedFiles=no`;
     - `init.defaultBranch=trunk`, which breaks any test that assumes a branch name.
   - Every git call a test makes, and every hook or CLI it spawns, then runs under that config.
   - The three test files that do not load `tests/helpers.js` today need it to get the config. `tests/evals.test.js` spawns git through the graders. The challenge should check whether `tests/detect.test.js` and `tests/release.test.js` need it too.
   - A comment in `helpers.js` says why each setting is there.
5. **No release bump** if the challenge agrees. `notes.js` ships, so its fix is user-visible, but only as a corrected file name in a note. Otherwise, bump to 0.6.7 with a one-line CHANGELOG entry. A test holds that a release bump changes both files together.

## Verification

- **With the hostile config in `helpers.js` and before the three fixes:** the three tests fail, as they do in the sweep. After the fixes, the whole suite passes.
- **The sweep again**, with each setting on its own, on top of the helpers config: no failures.
- **Mutation:** remove the explicit prefixes from `notes.js` and from `evals/lib.js` in turn; a test must fail each time with no extra environment.
- `npm run lint` and `npm test`.
