# A moved file fails the CI runner: its old lines are scanned as new

## The problem

The ratchet gates only the lines a change adds. A file that is moved or renamed has no new lines, but the rule runner treats every line in it as added. A plain `git mv` of a file that already has a suppression comment (or a line one of the project's rules bans) fails `node .potato/check.js --base origin/main`, the CI step `potato init` tells users to add. The only way past it is to remove the old suppression or the old violation in the same PR, which is exactly the "touch unrelated code to get green" pressure potato exists to remove. Users hit this when they reorganise directories.

Two places carry the defect:

1. **CI runner, `hooks/lib/rules.js` `main()`.** `hooks/lib/rules.js:267` lists changed files with `git diff --name-only --no-renames --diff-filter=AM`, so a rename becomes an add, and `scanFiles` is called without `renames` (`hooks/lib/rules.js:287`). `newSuppressions` then reads `git show <base>:<new path>`, which does not exist, so every suppression in the moved file counts as new (`hooks/lib/rules.js:206-213`).
2. **Custom rules, everywhere (CI, `potato check`, the Stop gate).** `addedLines` (`hooks/lib/rules.js:183-196`) runs `git diff -U0 <base> -- <new path>` with only the new path, so git cannot pair it with the old one and returns the whole file as added. `scanFiles` passes the rename only to `newSuppressions`, never to `addedLines` (`hooks/lib/rules.js:240,244`). The gate (`hooks/potato-gate.js:114-118`) and `potato check` (`bin/potato:183-186`) already compute `renames`, so for them the suppression half is right and only the custom-rule half is wrong.

## Evidence (reproduced, scratch repo)

Base: `a.js` with `// eslint-disable-line no-unused-vars` and `console.log(a)`, and a rule `no-console` in `.potato/rules.json`. Branch: `git mv a.js b.js`, nothing else.

- `node hooks/lib/rules.js --base main` → exit 1, two violations: `b.js:1 [no-new-suppression]` and `b.js:2 [no-console]`.
- `potato check --base main` → exit 1, `b.js:2 [no-console]` (the suppression is handled there because it passes `renames`).

Expected for both: clean, exit 0.

Tests: `tests/rules.test.js` covers added vs all scanning but no rename; nothing in `tests/` runs `rules.js main()` on a rename.

## Proposed change

In `hooks/lib/rules.js` only (it must stay Node built-ins only):

- `addedLines(root, rel, base, from)`: when `from` is given and differs from `rel`, diff the pair with rename detection (`git diff -U0 -M <base> -- <from> <rel>`) and parse the hunks for `rel`. If git does not pair them (similarity too low), the file is a rewrite and every line counts as added, which is what happens today.
- `scanFiles` passes `o.renames[rel]` to `addedLines` as well as to `newSuppressions`.
- `main()`: list changes with `git diff --name-status -z -M --diff-filter=AMR <base>`, build `renames` from the `R` entries, scan the new paths, and pass `renames` to `scanFiles`.

No change to the gate or `potato check`: they already build `renames` and will get the custom-rule fix through `scanFiles`.

Skipped: refreshing `.potato/check.js` copies already vendored into user repositories. Users get the fix by re-running `potato init`; the changelog entry will say so.

## Verification

- A test in `tests/rules.test.js` that builds a repo, commits a file with a suppression and a rule violation, `git mv`s it on a branch, and runs `node hooks/lib/rules.js --base main` as a child process: exit 0. The same test with one new suppression and one new `console.log` added to the moved file: exit 1, exactly those two lines reported. It fails on the current code.
- A test that `scanFiles` with `renames` reports no custom-rule hit on a moved, unchanged file (covers the gate and `potato check` path).
- Re-run the scratch reproduction above: both commands exit 0.
- `npm run lint`, `npm test`. The test that holds `rules.js` to built-ins keeps passing.
- Release bookkeeping per AGENTS.md: bump `package.json` and `.claude-plugin/plugin.json` to 0.6.2 with a `CHANGELOG.md` entry.
