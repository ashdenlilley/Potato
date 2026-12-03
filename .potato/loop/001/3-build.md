# Build: a moved file is compared with where it came from

## What changed

`hooks/lib/rules.js` (still Node built-ins only):

- `addedLines(root, rel, base, from)`: when `from` differs from `rel`, it diffs the pair with `-M` (`git diff -U0 -M <base> -- <from> <rel>`), so git sees the move and reports only real additions. The parser resets on every `diff --git` row and counts lines only in the diff whose `+++` side is not `/dev/null`, so the deleted side of an unpaired rename (a rewrite) adds nothing and its header is never read as content.
- `scanFiles` passes `renames[rel]` to `addedLines`, so custom rules no longer fire on a moved file's old lines. Before, it passed the rename only to `newSuppressions`. This fixes `potato check` and the Stop gate as well, which already build `renames`.
- `newSuppressions` passes `from` to `addedLines`, so the line it reports for a new marker in a moved file is the new one.
- `main()` (the CI runner): lists changes with `git diff --name-status -z -M --diff-filter=AMRC`, parses `R`/`C` entries as score, old path, new path, scans the new paths, and passes the `R` pairs as `renames`. A copy is not a rename: its lines are new where they now are.

`tests/rules.test.js`, three new tests:

- The CI runner, run as a child process, exits 0 on a committed `git mv` of a file with a suppression and a rule violation. With a new suppression and a new violation added above the old ones, it exits 1 and reports exactly `src/b.js:1 no-new-suppression` and `src/b.js:2 no-timer`.
- `scanFiles` on a staged `git mv`: no hits with `renames`, 2 hits without.
- `addedLines` on a rename git does not pair (`src/z.js` to `src/a.js`, fully rewritten): exactly the two new lines, nothing from the deleted side.

Release 0.6.2: `package.json`, `.claude-plugin/plugin.json`, and a `CHANGELOG.md` entry that says what is still read as all new.

## Verification

- With the old `hooks/lib/rules.js` restored (`git stash`), the first two new tests fail and the third passes. The third passes because the old code ignored `from`; it guards the new parser branch.
- With the change, `node --test tests/rules.test.js` passes 9 of 9.
- `npm run lint`: clean.
- `npm test`: 129 tests, 128 pass, 0 fail, 1 skipped. The skipped test is the ruff sensor test, which skips because ruff is not on PATH; it was skipped before the change too.
- The scratch reproduction from research (`git mv a.js b.js` with an old suppression and an old `console.log`): `node hooks/lib/rules.js --base main` and `potato check --base main` both exit 0. Both exited 1 before.

## Not done (stated in the changelog)

- A file moved with plain `mv` and not yet added to git is still read as all new in the gate (`addedLines` takes the whole of an untracked file).
- `hooks/potato-sense.js` (per-edit checks) still calls `scanFiles` without renames.
