# Research: CI keeps running an old copy of the rule runner, and nothing says so

## The problem

`potato init` copies `hooks/lib/rules.js` to `.potato/check.js`, which users commit and run as their CI merge gate (`README.md:209`, `bin/potato:221`). Nothing ever compares that copy with the plugin's runner again.

When the plugin is updated, the hooks run the new rules logic, but CI keeps the old one until someone happens to re-run `potato init`. No hook, `potato doctor` or `potato status` notices. The only places `check.js` appears outside `init` are:
- a comment (`hooks/lib/rules.js:4`);
- the protected-files list (`hooks/lib/runtime.js:67`).

The CHANGELOG asks users to re-run `init` in four entries (`CHANGELOG.md`, the "Re-run `potato init`…" lines). That is prose doing a check's job. The cycle 11 audit named this as the higher-layer fix for its own CHANGELOG finding (`.potato/loop/011/4-audit.md`, "Left for the next cycle").

The fixes a stale copy misses are not cosmetic. In this loop alone, the runner changed in cycles 1, 2, 5, 7, 10 and 11 (`git log -- hooks/lib/rules.js`). Several of them closed fail-opens or false failures in exactly that CI step:

| Cycle | What the runner fixed |
|---|---|
| 1 | a `git mv` of a file with an old suppression failed CI |
| 2 | a broken `.potato/rules.json` turned the rules off and CI still passed |
| 5 | with potato in a subdirectory, a committed violation exited 0 "clean" |
| 11 | a BOM'd `config.json` dropped `guard.allow` in CI |

A user who set up before any of these still has the old behaviour in CI, while the hooks on their machine behave differently. The two disagree with no word.

`init` already treats any difference as stale: it rewrites `check.js` whenever its text differs from `rules.js` (`bin/potato:209-214`). So "differs" is the plugin's own definition of out of date, and a check can use the same test.

## The change

1. **One function,** `runnerStale(root)`, next to the code that reads it. It is true when `.potato/check.js` exists and its text, with CRLF read as LF, differs from the plugin's `hooks/lib/rules.js` read the same way.
   - CRLF matters: a committed `check.js` checks out with CRLF on a Windows machine with `core.autocrlf=true`, which this one has. That alone must not count as stale.
   - It is false when there is no `check.js`. Not vendoring the runner is a choice.
2. **`potato doctor`** prints a `gap:` line: ".potato/check.js is an older copy of the rule runner than this plugin's, so CI checks rules differently from the hooks. Run `potato init` to refresh it, then commit it." This does not fail doctor: the baseline being green is a separate question.
3. **The Stop gate** tells the human the same, once per session, through the existing `unreadConfig` once-per-session mechanism (`hooks/potato-gate.js:400-415`).
   - It is never sent to the model, and it never blocks.
   - That reaches users who never run `doctor`, which is most of the ones who need it.
   - It is one more `said` entry, keyed so that "once" holds.

## Not proposed

- **Refreshing `check.js` automatically from a hook.** The file is protected, committed, and CI's own. Changing it is the human's call.
- **A version stamp in the runner.** The plain text comparison is the test `init` already uses, and it needs no release discipline.

## Verification

- **Tests:** in `tests/cli.test.js` beside "init vendors a runner…", and in `tests/gate-extras.test.js` beside the unreadable-rules once-per-session test:
  - after `potato init`, `doctor` has no stale line;
  - with `check.js` changed by one line (an older copy), `doctor` prints the gap and still exits 0 on a green baseline;
  - the same file with CRLF line endings is not stale;
  - the Stop gate's systemMessage names `.potato/check.js` and `potato init` on the first stop and not on the second;
  - mode `off` says nothing;
  - no `check.js` at all says nothing.
- **Old code:** each test must fail on it.
- **Mutation:**
  - drop the CRLF normalisation;
  - always false;
  - drop the "once" key;
  - report when `check.js` is missing.
- **`npm run lint` and `npm test`.**
