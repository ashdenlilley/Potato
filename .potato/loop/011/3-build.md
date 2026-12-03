# Build: one BOM-tolerant JSON reader for what people and editors write

## What changed

- **`hooks/lib/rules.js`**
  - The BOM strip that `parseRules` did is now `parseJson(text)`, exported. `parseRules` is the same function under its old name, so every existing caller is unchanged.
  - The CI runner's read of `.potato/config.json` (`main`, formerly a bare `JSON.parse`) uses `parseJson`.
  - No import was added, so `rules.js` still uses only Node built-ins.
- **`hooks/lib/detect.js`:** `detectJs` reads `package.json` with `parseJson`.
- **`hooks/lib/deps.js`:** `fromPackageJson` uses `parseJson`. That one function serves the guard, the Stop gate and `potato size`. `deps.js` now requires `./rules`, which requires nothing from `deps.js`.
- **Tests**
  - **`tests/detect.test.js`,** inside the "JS: scripts win…" test: a BOM'd `package.json` with `lint` and `test` scripts gives `npm run lint` and `npm test --silent`. The gaps must not include "no checks detected" or "no "test" script".
  - **`tests/features.test.js`,** a new test, "deps: a package.json with a byte-order mark…", end to end through the hooks:
    - the guard asks on an Edit adding `left-pad` to a BOM'd manifest;
    - it asks on a Write that adds the mark and `left-pad` together;
    - it says nothing on a Write that only adds the mark;
    - strict mode refuses the Edit;
    - the Stop gate names `sneaky` added around the guard to a BOM'd manifest;
    - in strict mode, a BOM'd base rewritten without the mark (as npm writes it) and with only a version bump does not block and names no dependency.
  - **`tests/rules.test.js`,** a new test, "CI runner: guard.allow in a config.json with a byte-order mark is honoured…": `rules.js --base` on a change that adds `// eslint-disable-line`, with `{"guard":{"allow":["eslint-disable"]}}` behind a BOM, exits 0 with "clean".
- **Release:** 0.6.12 in `package.json` and `.claude-plugin/plugin.json`, with a CHANGELOG entry.

## Verified

- **The reproduction** (`C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c11-repro.js`) now gives the same checks and `["b"]` with and without the BOM.
- **Old code:** with `hooks/lib/rules.js`, `detect.js` and `deps.js` from `HEAD`, all three new or extended tests fail.
  - Run alone on the old `deps.js`, from a temporary copy of the test that was then deleted, the strict-mode case blocks with "new dependencies: a (package.json), b (package.json)".
- **Mutation** (`C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\mutate11.js`): all caught, and the sources were restored each time.
  - bare `JSON.parse` in `detect.js`: 1 test fails;
  - bare `JSON.parse` in `deps.js`: 1 fails;
  - bare `JSON.parse` at the runner's config read: 1 fails;
  - no strip in `parseJson`: 6 fail.
- **`npm run lint`:** clean.
- **`tests/detect.test.js`, `tests/rules.test.js` and `tests/features.test.js`:** 37 of 37 pass.
- **The full suite** is left to the gate.

## Not done or not verified

- **The notebook reader** (`hooks/potato-guard.js:46`) still uses a bare `JSON.parse`. A BOM'd `.ipynb` lets a suppression added by NotebookEdit past the guard. This was kept out of scope in the challenge, because Jupyter does not write BOMs. That the Stop gate catches it instead is inferred, not run.
- **Not checked:** whether Claude Code's Edit and Write tools keep a BOM. The guard reads the disk either way.
- **Not run:** Linux and macOS.
