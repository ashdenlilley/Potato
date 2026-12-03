# Challenge: a package.json that starts with a byte-order mark hides the project's checks and every new dependency

The `potato:adversary` reproduced the defect end to end and found that nothing earlier strips the BOM. The note survives, with a wider scope in one file and corrected wording.

## Objections

1. **The defect is real and nothing upstream hides it. Held, in the note's favour.**
   - The guard reads the manifest from disk (`hooks/potato-guard.js:22-28`) and `resulting()` (`:31-41`) applies the edit to that text, so a BOM survives whatever the Edit tool does.
   - The gate compares `git show` output with `readOr` (`hooks/potato-gate.js:156-157`). Neither strips it.
   - The guard, the gate and the CLI all rely on `deps.added`, so there is no backstop.
   - Both reproductions ran again: with a BOM, no checks are found and no new dependency is seen; npm runs a script from the same file with status 0.
2. **The scope misses the CI runner's config read. Held.**
   - `hooks/lib/rules.js:369` reads `.potato/config.json` with a bare `JSON.parse`. A BOM'd config therefore drops `guard.allow` and `guard.exclude` in CI, while the hooks honour them through `loadConfig` → `parseRules`.
   - The adversary's `c11-ci.js` gives status 0 with a plain config and status 1 with `[no-new-suppression]` with a BOM'd one.
   - That fails closed and visibly, but the note's claim that `rules.js` "already strips a BOM for config.json" is only half true. The fix is one call in the file this cycle already changes. **In scope, with a test.**
3. **`bin/potato:368-376` is `potato size`, not `potato check`. Held.** `cmdCheck` (`bin/potato:170`) never reads manifests. The label is corrected below.
4. **The note misses the opposite symptom, which is the likelier one. Held.**
   - If the base `package.json` has a BOM and the new one does not, every existing dependency reads as new: `deps.added(name, BOM+'{a,b}', '{a,b}')` gives `["a","b"]`.
   - npm drops the BOM whenever it rewrites the file (`npm pkg set` showed this). So after any npm write, the gate compares a BOM'd base from git with a BOM-less working tree, and in strict mode it blocks on "new dependencies: <every one>".
   - The fix covers it, and a test must pin it.
5. **The notebook reader fails open too. Held as a fact, kept out of scope.**
   - `c11-nb.js`: a NotebookEdit that adds `# noqa: F401` to one cell of a BOM'd notebook is not denied. The cell lookup at `hooks/potato-guard.js:46` returns null, the whole file becomes "before", and an existing `# noqa` cancels the new one.
   - Jupyter does not write BOMs, and the line-based suppression scan at Stop and in CI should still catch it (inferred, not run).
   - It is left for a later cycle and recorded here.
6. **The value is modest. Held.**
   - A BOM'd manifest only lasts until the next npm write.
   - The agent cannot add a BOM from the shell, because the guard denies shell writes to manifests (`hooks/potato-guard.js:204-208`).
   - Two wording corrections:
     - PowerShell 5.1's `Out-File` writes UTF-16LE by default. Only `Set-Content -Encoding UTF8` and `Out-File -Encoding UTF8` write UTF-8 with a BOM.
     - The `/potato:init` mitigation is weaker than stated. `potato init` writes no `checks` (`bin/potato:207`), and the skill pins checks only when detection misses them (`skills/init/SKILL.md:11`).
   - It is still a silent fail-open of the dependency check, and a false block in strict mode (objection 4), with a small fix. **Worth a small cycle.**
7. **No other `package.json` reader. Held, in the note's favour.** Only `detect.js` and `deps.js` read it. tsconfig, eslint and biome configs are only checked for existence (`hooks/lib/detect.js:64-65`, `:81-83`). Every other `JSON.parse` reads potato's own state, tool output or stdin.
8. **The tests can fail. Held, in the note's favour.**
   - Every proposed case fails on the old code.
   - Removing the strip from the shared helper is already caught by `tests/rules.test.js:179` and `tests/settings.test.js:249`.
   - Detection tests live in `tests/detect.test.js`, which is the better home for the detection case.

## The plan that survives

- **`hooks/lib/rules.js`**
  - The BOM strip in `parseRules` becomes `parseJson(text)`, exported. `parseRules` keeps its name and behaviour for its callers by calling `parseJson`.
  - The CI runner's config read (`:369`) uses `parseJson`.
  - No new import.
- **`hooks/lib/detect.js:48`** and **`hooks/lib/deps.js:10`** use `rules.parseJson`. `deps.js` requires `./rules`, which needs nothing from `deps.js`, so there is no cycle.
- **Tests**
  - **`tests/detect.test.js`:** a BOM'd `package.json` with `lint` and `test` scripts is detected as with a plain one.
  - **`tests/features.test.js`,** next to `:39` and `:58`, end to end through the hooks:
    - gate mode: an Edit adding a dependency to a BOM'd `package.json` asks;
    - strict mode: the same is refused;
    - a BOM added in the same edit as a new dependency still asks;
    - the Stop gate names a dependency added around the guard to a BOM'd manifest;
    - a base with a BOM and a working tree without one, with the same dependencies: the Stop gate in strict mode does not block and names no dependency;
    - `potato size` (`bin/potato:368-376`) calls the same `deps.added`, so the shared fix covers it without a test of its own.
  - **The CI runner:** with `.potato/config.json` BOM'd and `guard.allow` set, `rules.js --base` must honour the allow. This goes beside the existing runner tests.
- **On the old code,** each new case must fail. I will run them against `git show HEAD:` copies.
- **Mutation:**
  - bare `JSON.parse` back in `detect.js`;
  - the same in `deps.js`;
  - the same at the runner's config read;
  - the strip removed from `parseJson`.
- **Release:** 0.6.12, with a CHANGELOG entry.
