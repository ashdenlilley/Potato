# Build: tests edited in place go through the same comparison as moved tests, with no path on a command line

## What changed

- **`hooks/lib/notes.js`**
  - `changedExpectations` (the `git diff -U0 … -- <up to 200 paths>` call) is removed, together with its export. It had no other caller.
  - `movedExpectations` becomes `lostExpectations(root, base, pairs)` over `{ path, from }` pairs, and its 200 cap is removed.
    - It reads each current text and fetches the base texts with `git.showAll`: one `cat-file --batch`, with the paths on stdin.
    - It flags a file when a line that asserts or states an expected value in the old text has no identical line left in the new text. Lines are compared as a multiset, after `trimEnd`.
  - `collect` sends both kinds of row to it: `M` test rows as `{ path, from: path }`, and `R` test-to-test moves as before.
- **The behaviour change,** stated in the comment and the CHANGELOG: an assertion that only moved within its file, unchanged, is no longer reported. The old diff reported it as a removal.
- **`tests/gate-extras.test.js`:** a new test, "notes: assertions removed from tests edited in place are named whatever the count, length or spelling of their paths".
  - **In-process `notes.collect`:** 201 tracked tests under paths of about 185 characters, each losing an assertion. The note must name them with "and 196 more".
  - **Through the gate,** for tests edited in place:
    - `tests/tést.test.js` and `tests/a b.test.js`, each losing an assertion;
    - `tests/edit.test.js` with `f(1), 2` → `f(1), 3`;
    - `tests/order.test.js` with its two assertions swapped.
    - The gate must run green and name exactly `tests/a b.test.js, tests/edit.test.js, tests/tést.test.js`.
- **Release:** 0.6.11 in `package.json` and `.claude-plugin/plugin.json`, with a CHANGELOG entry.

## Verified

- **The new test passes.**
- **On the old `notes.js`** (`git show HEAD:hooks/lib/notes.js`):
  - the 201-file part fails with an empty note (`actual: ''`);
  - the gate part alone, run from a temporary copy of the test that was then deleted, fails with `tests/a b.test.js\t, tests/edit.test.js, tests/order.test.js, "b/tests/t\303\251st.test.js"`. That shows the garbled names and the reordered test the old diff flagged.
- **Mutation** (`C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate10.js`): every mutation was caught, and the source was restored each time (`git status` shows only the intended files). The defects put back were:
  - the 200 cap restored: 1 test fails;
  - `trimEnd` dropped on the current text: 1 fails, the cycle 8 CRLF case;
  - `M` rows not sent to the comparison: 2 fail;
  - the old `git diff` for `M` rows: covered by the old-code run above.
- **`npm run lint`:** clean.
- **`tests/gate-extras.test.js`, `tests/subdir.test.js` and `tests/moves.test.js`:** 32 of 32 pass. This includes the cycle 8 move, CRLF, oversized-file and subdirectory note tests.
- **The full suite** is left to the gate.

## Not done or not verified

- **CI runs on Linux and macOS,** where 37,000 characters fit on a command line. There, the 201-file case guards only the cap. The command-line part only bites on Windows.
- **`showAll`'s 64 MB buffer:** if the base texts of the edited tests passed 64 MB in all, the note would be lost. That is far beyond the command-line case, and not tested.
- **Not run:** Linux and macOS.
