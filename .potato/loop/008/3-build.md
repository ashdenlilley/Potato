# Build: a moved test that loses an assertion gets the "assertions changed" note

## What changed

- **`hooks/lib/notes.js`**
  - New `movedExpectations(root, base, moves)`. For each moved test (an `R` row where both `from` and the new path are tests), it compares the base version (`git show <base>:./<from>`) with the current file (`rules.readText`).
    - Every expectation line of the base version (`EXPECTED`) must find an identical line in the new file. Each line is matched at most once, so removing one of two identical assertions counts. Only trailing whitespace is ignored, which takes care of CR line endings.
    - A file whose base version cannot be shown, or whose current text reads as empty (binary, over 2 MB), is skipped. The comparison is capped at 200 files, like the edit-in-place one.
  - `collect` adds these files to the existing "assertions changed or removed in existing tests" note.
- **`tests/gate-extras.test.js`:** one new end-to-end gate test, "a test moved with git mv or a plain mv and stripped of an assertion…". It uses a fixture of eight assertion lines, so git still pairs the move. The cases:
  - **Gets the note**, naming `tests/b.test.js`:
    - `git mv` plus one assertion removed;
    - a plain `mv` plus one assertion removed;
    - a move the session committed;
    - one of two identical assertions removed.
  - **Gets no note:**
    - a pure plain `mv`;
    - a plain `mv` with an assertion added;
    - CRLF written over an LF file (`core.autocrlf true` pinned in the fixture);
    - a stray stored CRLF dropped (`core.autocrlf false` pinned, with the base renormalised and committed);
    - a moved test over 2 MB (one long line, so the change stays small in lines).
  - **Subdirectory layout** (potato in `pkg/`): the note names `tests/b.test.js` relative to `pkg/`.
- **Release:** 0.6.9 in `package.json` and `.claude-plugin/plugin.json`, with a CHANGELOG entry.

## Verified

- **The reproduction** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c8-movedtest.js`) now prints `assertions-note=true` for `git mv` and plain `mv`, in gate and strict mode. Before the change it printed `false` in those four cases.
- **Mutation** (`C:\Users\user\AppData\Local\Temp\claude\9204a619bb039e24\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate8.js`): all 5 caught. The sources were restored after each run (`git diff --stat hooks` showed only `notes.js`). The defects put back were:
  - no `R` rows;
  - a set instead of a multiset;
  - CR not ignored in the base version;
  - CR not ignored in the current file;
  - no skip for empty text.

  The "no `R` rows" mutation is the code as it was, so the test fails on the old code.
- **Two test cases were vacuous at first,** and both were fixed:
  - **CRLF:** this machine's `core.autocrlf=true` normalised the stored version, so the comparison never saw a `\r`. Each fixture now pins `core.autocrlf`, and both directions are tested.
  - **Oversized file:** 220,000 padding lines turned the stop into the large-change reviewer prompt, so the note was never in the output being checked. It is now one long line.
- **`npm run lint`:** clean.
- **`npm test`:** 162 tests, 161 pass, 0 fail, 1 skipped (the existing skip).

## Not done or not verified

- **Reordered lines:** moving lines around within a moved file gets no note. A diff of an edit in place might report it. The challenge accepted this difference.
- **Split tests:** a test split in two files is not covered.
- **Size line:** a moved file still counts as all added (`addedByKind --no-renames`).
- **Not run:** Linux or macOS. The CRLF cases pin `core.autocrlf` per fixture, so they should not depend on the machine.
