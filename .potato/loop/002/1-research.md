# A broken .potato/rules.json turns the rules off and CI still passes

## Notes from cycle 1

Cycle 1 fixed moved files in the rule runner. Its audit left two gaps:

- **Per-edit checks on a moved file:** `hooks/potato-sense.js` still blocks edits to a `git mv`'d file because of its old custom-rule lines. Reproduced this cycle: an edit to line 2 of a moved file is blocked on an old `setTimeout(` on line 1.
- **Files moved with plain `mv`.**

Nothing was refuted. The per-edit gap is real, but it is a false positive in an edge case: it needs a custom rule, an old violation and a moved file. This cycle takes a defect that fails open instead.

## The problem

When `.potato/rules.json` cannot be read, every project rule is off, and nothing a human looks at says so:

- **The CI runner passes.** `hooks/lib/rules.js` `main()` prints `res.error` to stderr (`hooks/lib/rules.js` `if (res.error) console.error(res.error)`, just before the hits check). It then exits 0 with `potato: 0 rule(s), N file(s), clean.` That is the merge gate `potato init` sets up (`README.md:209`), and nobody reads the log of a green CI run.
- **The Stop gate says nothing.** `hooks/potato-gate.js:115-120` calls `rules.scanFiles` and uses `scan.hits` and `scan.noted`. It never looks at `scan.error`. `grep -n "error" hooks/potato-gate.js` finds no use of it.
- **`potato check` passes.** `bin/potato:187` prints the error, then exits 0 when there are no hits.
- **The per-edit check passes silently.** `hooks/potato-sense.js:31` ignores `scan.error` too.

The one place the error appears is the SessionStart context (`hooks/lib/instructions.js:89`), and that goes to the agent, not the human.

`loadRules` (`hooks/lib/rules.js:114-131`) is right to keep the good rules when one regex is bad (`tests/rules.test.js` "a broken rules file is reported, not fatal"). What is wrong is that the callers who answer to a human treat "the rules could not run" as "clean".

How it happens:

- A merge conflict in `rules.json`, which is a committed, shared file.
- A hand edit with a JSON typo. Rules are removed by a human editing the file (`README.md:154`).
- A regex that is valid in the author's head but not in JavaScript.

Any of these silently drops every rule, or one rule, from CI and from the gate. That is the exact fail-open potato exists to prevent. AGENTS.md says "Hooks fail open, fast and visibly: … tells the human its checks did not run." Here they fail open invisibly.

## Evidence (reproduced)

Script: `C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\broken-rules-repro.js`. The base commit has a `no-timer` rule. The change adds `setTimeout(go, 0);`.

- **`rules.json` with a merge-conflict marker:**
  - The CI runner exits **0**, stdout `potato: 0 rule(s), 1 file(s), clean.`, with the JSON error on stderr only.
  - The per-edit check passes the edit with no output.
- **One bad regex (`(`) beside the good rule:**
  - The CI runner exits 1, but only because the good rule hit.
  - With no hit, the same file exits 0, and the bad rule is silently skipped.

## Proposed change

1. **CI runner (`hooks/lib/rules.js` `main()`):** when `res.error` is set, print the hits (if any), then the error with "its rules did not run", and exit **2**, the code `main()` already uses when it cannot do its job (missing merge base, failed diff). A rules file that cannot be read fails CI until it is fixed.
2. **`potato check` (`bin/potato:187`):** the same. Print the error and exit non-zero through `fail()`, after printing any hits.
3. **Stop gate (`hooks/potato-gate.js` after the scan):** when `scan.error` is set, add a note for the human: `.potato/rules.json could not be read, so <what> did not run: <error>`. It is a note, not a blocking problem. The file is protected and may predate the session, so blocking the agent on it would only burn attempts. Notes reach the human as the gate's `systemMessage` (`hooks/potato-gate.js:384-385`).

Skipped:

- **The per-edit check (`potato-sense.js`).** The agent already gets the error at SessionStart, and blocking every edit on a file the agent may not be allowed to touch is noise.
- **The moved-file per-edit gap.** Left for a later cycle.

## Verification

- **`tests/rules.test.js`:** run the CI runner as a child process on a repo whose `rules.json` has invalid JSON and a change with no violations. Expect exit 2, with the error on stderr. A second test uses one bad regex beside a good rule that does not fire: exit 2. Both fail today, with exit 0.
- **`tests/cli.test.js` (or `rules.test.js`):** `potato check` on a broken `rules.json` exits non-zero and names the file.
- **An end-to-end Stop-gate test (`tests/gate-extras.test.js` style):** a session with a broken `rules.json` and a green gate gets a `systemMessage` naming `.potato/rules.json`.
- **This repository:** confirm `.potato/rules.json` is absent or valid, so CI stays green. Missing (ENOENT) is not an error (`hooks/lib/rules.js:119`).
- **Re-run the reproduction:** the CI runner exits 2 in both cases.
- **Also:** `npm run lint`, `npm test`, and a version bump to 0.6.3 with a changelog entry.
