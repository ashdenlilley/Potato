# Challenge: a moved file fails the CI runner

The potato:adversary subagent reproduced the defect on today's code and could not refute it. The plan survives with five changes.

## Objections

1. **Is the defect real and does it matter?** It does not refute the plan. Reproduced: `node hooks/lib/rules.js --base main` exits 1 on a pure `git mv`, and `potato check --base main` exits 1 on the custom-rule line. Users run the runner as their CI merge gate (`README.md:209`, `bin/potato:219`). `main()` staying on `--no-renames` looks like an oversight from the gate's rename fix; nothing depends on it. Re-running `potato init` refreshes a vendored `check.js` whose content differs (`bin/potato:209`).
2. **Does `git diff -U0 -M <base> -- <from> <rel>` pair the rename?** It does not refute the plan. It pairs a committed rename (the CI case) and a staged `git mv` (the gate case), and `-M` overrides `diff.renames` config. An untracked new path (a plain `mv`) never reaches the diff: `rules.js:184-185` takes the whole file. **Held as a scope correction:** the note's "everywhere" is wrong. A plain `mv` in the gate stays unfixed.
3. **The hunk parser counts `+++ /dev/null` as content when git returns two diffs.** **Held.** When the pair does not match (a rewrite) and `<from>` sorts after `<rel>`, `n` is non-zero from the first diff, so the second diff's header is read as a line (`rules.js:190-194`). Fix: reset `n = 0` on each `diff --git ` row.
4. **Suppression line numbers stay wrong.** **Held.** `newSuppressions` calls `addedLines` without `o.from` (`rules.js:214`), so on a moved file `slice(-extra)` can report an old marker instead of the new one. Pass `o.from` there too. The test puts the new marker above an existing one.
5. **Parsing `-z --name-status`.** It does not refute the plan. `R`/`C` entries are `<status><score>\0old\0new\0`. Parse both as three fields. `-z` disables quotepath, and paths use `/` on Windows. When the rename limit is exceeded, git falls back to A+D, which is today's behaviour and fails closed.
6. **`potato-sense.js` stays unfixed.** **Held as a stated gap, not in scope.** `hooks/potato-sense.js:31` calls `scanFiles` with no renames, so per-edit checks still flag old custom-rule lines in a `git mv`'d file. Fixing it means a rename-detecting diff on every edit. Left for a later cycle.
7. **Would the tests fail today?** They would, with one caveat that **held**: the `scanFiles` test must use `git mv`. `fs.renameSync` leaves the new file untracked, and `addedLines` then takes the whole file no matter what.

## The plan that survives

All in `hooks/lib/rules.js` (Node built-ins only):

- `addedLines(root, rel, base, from)`: when `from` is set and differs from `rel`, run `git diff -U0 --no-color --no-ext-diff -M <base> -- <from> <rel>`. Otherwise keep today's command. In the parser, reset `n = 0` on every `diff --git ` row, and count `+` lines only inside the diff whose `+++ b/<rel>` header names `rel`.
- `scanFiles` passes `o.renames && o.renames[rel]` to `addedLines`.
- `newSuppressions` passes `o.from` to `addedLines` (line 214).
- `main()`: `git diff --name-status -z -M --diff-filter=AMRC <base>`. Parse `A`/`M` as one path and `R`/`C` as old then new. Scan the new paths and pass `renames` (the `R` entries only) to `scanFiles`.

## Tests (`tests/rules.test.js`)

- **CI runner:** run it as a child process on a repo where a file with a suppression and a rule violation is `git mv`'d on a branch. Expect exit 0.
- **The same, with a new marker and a new violation added to the moved file:** the new marker sits above the old one. Expect exit 1, with exactly the new lines reported.
- **`scanFiles` with `renames` after a `git mv`:** no custom-rule hit on unchanged lines.
- **Parser:** a rename where git does not pair the two paths does not report `++ /dev/null`.

Then run `npm run lint` and `npm test`, and repeat the scratch reproduction.

Release 0.6.2: bump `package.json` and `.claude-plugin/plugin.json`, and add a `CHANGELOG.md` entry. The entry says that plain `mv` (untracked) and per-edit checks still count a moved file's lines as new.
