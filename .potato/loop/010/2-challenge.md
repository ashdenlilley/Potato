# Challenge: editing many tests under long paths loses the "assertions changed" note on Windows

The `potato:adversary` read the note against the code. The defect holds, but the proposed fix does not survive as written. The cycle goes ahead with a different fix that already exists in the codebase.

## Objections

1. **The defect is real and reachable. Held, in the note's favour.**
   - `hooks/lib/git.js:13` returns `r.stdout || ''` without looking at `r.error`.
   - The path is `hooks/potato-gate.js:125` → `collect` → `hooks/lib/notes.js:73`.
   - The reproduction gave the same result again: 200 files → 0 flagged, 120 → 120.
2. **Value is modest. Held.**
   - It needs Windows and about 200 edited tests with long paths.
   - The 200 cap only loses names from the "and N more" count, unless none of the first 200 files is flagged.
   - It is still the item cycle 9's audit left open, and it fails open without a word.
3. **A whole-tree diff filtered on raw `+++ b/` headers drops quoted paths. Held: this refutes the proposed change.**
   - git quotes non-ASCII paths, and a path with a space gets a trailing tab in the header.
   - The adversary edited `tests/tést.test.js`, `tests/a b.test.js` and `tests/plain.test.js`:
     - the current code flags all three, but two come out with garbled names (`"b/tests/t\303\251st.test.js"`, `tests/a b.test.js\t`);
     - the proposed filter flags only `plain`.
   - The garbled names are an existing bug of their own.
4. **A whole-tree `-U0` patch can pass `git.git`'s 64 MB output buffer. Held: this refutes the proposed change.**
   - That patch includes every changed line of every tracked file, not only the session's tests.
   - Rewriting one 40 MB tracked file gave `ENOBUFS`, and every test sorted after it was lost silently.
   - `numstat` prints one row per file, so the note's claim that the cost was "already paid" was wrong.
5. **A better fix is already in the codebase. Held. This is the plan that survives.**
   - `movedExpectations` (`hooks/lib/notes.js:44`) reads base texts through `git.showAll`. That is one `cat-file --batch` with paths on stdin, so it has no argv limit, reads only the test files, and parses no headers.
   - It compares the current text against the base text as a multiset of lines.
   - The adversary fed the same 200 long-path files through it: all 200 were flagged, in 534 ms.
   - **Difference from today:** an assertion line that is only moved within the file, unchanged, is no longer flagged. A diff reports that as a removal plus an addition. A rewritten or deleted assertion is still flagged.
6. **A glob pathspec built from `cfg.guard.tests` is not an alternative. Held.** potato's globs use `{a,b}` braces and match bare names against the basename (`hooks/lib/rules.js:75`, `:103`). git pathspecs do neither.
7. **The verification as written could not fail on two of its own mutations. Held.**
   - "Restore the 200 cap" cannot fail with exactly 200 files.
   - "Drop the want-set filter" needs a test outside the set that loses an assertion.
   - CI runs on `ubuntu-latest` and `macos-latest` (`.github/workflows/ci.yml:16`), where a 37,000-character command line does not overflow. The argv part of the test only bites on Windows, as cycle 9's does.
8. **The grep claim holds.** Every other spread passes one or two paths (`hooks/lib/rules.js:229`, `:243`, `hooks/lib/git.js:141`).

## The plan that survives

Send edited tests (`M`) through the same comparison that moved tests already use, and delete the `git diff` path.

- **`hooks/lib/notes.js`**
  - `movedExpectations` becomes one function over `{ path, from }` pairs. An `M` row is `{ path, from: path }`.
  - `collect` passes both `M` tests and `R` test-to-test moves to it.
  - `changedExpectations` and its export are removed. It has no other caller.
  - The `.slice(0, 200)` cap goes, because the reads no longer grow with a command line. `few()` already shortens what is shown.
- **The test,** in `tests/gate-extras.test.js` next to the cycle 8 note test, in-process through `notes.collect`:
  - 201 tracked test files under paths of about 185 characters, each losing its assertion: all are flagged, and the note says "and 196 more". This catches a returned cap and, on Windows, the command-line limit.
  - `tests/tést.test.js` and `tests/a b.test.js`, each losing an assertion: both are flagged under their real names. This catches the existing garbled-name bug on every OS.
  - A test whose assertion is rewritten (`toBe(1)` → `toBe(2)`) is flagged.
  - A test whose assertions only move within the file is not flagged. This pins the new behaviour.
- **The existing note tests stay green:** the in-place edit, `git mv`, plain `mv`, CRLF and the subdirectory layout (`tests/gate-extras.test.js:308`, `:358`; `tests/subdir.test.js:130`).
- **Mutation:**
  - restore the 200 cap;
  - compare on raw lines without `trimEnd`, which the CRLF case should catch;
  - stop sending `M` rows to the comparison;
  - put the old `git diff` back for `M` rows, which should fail on the quoted-name case.
- **CHANGELOG and version bump** (0.6.11).
