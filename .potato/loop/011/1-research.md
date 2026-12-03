# Research: a package.json that starts with a byte-order mark hides the project's checks and every new dependency

## The problem

If a project's `package.json` begins with a UTF-8 byte-order mark, potato cannot read it, and two checks fail open.

npm reads such a file without complaint. It is what Windows PowerShell 5.1's `Set-Content -Encoding UTF8` / `Out-File` and some Windows editors write. potato parses the file with a bare `JSON.parse`, which rejects the BOM. Both readers swallow the error:

1. **`hooks/lib/detect.js:48`.** `detectJs` falls back to `pkg = {}`, so a project that relies on detection gets no `lint` and no `test` check.
   - The gate then runs nothing for JS. It says "no checks detected: run /potato:init" once, and "no "test" script in package.json", although the script is there.
   - The agent can finish with red tests.
2. **`hooks/lib/deps.js:10`.** `fromPackageJson` returns `[]` for the old and the new text alike, so `deps.added` finds no new dependency. Every place that relies on it is blind:
   - the guard on an Edit or Write of the manifest (`hooks/potato-guard.js:235-237`);
   - the Stop gate (`hooks/potato-gate.js:155-157`);
   - `potato check` (`bin/potato:368-376`).
   - Adding a dependency is supposed to ask the human in gate mode and be refused in strict mode. Here it says nothing.
   - If the BOM appears in the same edit as the new dependency, that is missed too: before parses, after does not.

The codebase already knows about this: `hooks/lib/rules.js:130-134` strips a BOM for `.potato/rules.json` and `.potato/config.json` ("a byte-order mark from a Windows editor is not part of the JSON"). Cycle 3 and the "rule add on a rules file with a byte-order mark" test came from the same class. The two readers of the user's own `package.json` were left on the unpaved path.

The other `pyproject.toml`, `Cargo.toml` and `requirements*.txt` parsers are unaffected: `String.prototype.trim` strips U+FEFF, and the reproduction confirms they still see `b`.

## Evidence

The reproduction is `C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c11-repro.js`. It runs in-process against the current `hooks/lib`, on `{"scripts":{"lint":"eslint .","test":"node --test"}}`:

| | Checks found | Gaps reported | New dependencies (`a` → `a`, `b`) |
|---|---|---|---|
| Plain | `lint: npm run lint`, `test: npm test --silent` | — | `["b"]` |
| With a BOM | **none** | "no checks detected", "no JS/TS linter", **"no "test" script in package.json"** | **`[]`** |

npm 11.20.0 runs a script from the same BOM'd file: `npm run hi` printed `42` with status 0 (`C:\Users\user\AppData\Local\Temp\claude\1e4ec6eb4c755c98\accef290-5c20-4ac7-8c5a-74fb6c041c36\scratchpad\c11-npm.js`).

**Mitigation, which limits the reach of the first failure but not the second:** a project set up with `/potato:init` lists its checks in `.potato/config.json`, and that replaces detection. The dependency check runs either way.

## The change

There should be one BOM-tolerant JSON reader for files that a human or editor writes, and both `package.json` readers should use it.

- **`hooks/lib/rules.js`** already has the code inside `parseRules`. Expose it under a name that says what it is, `parseJson`. Keep `parseRules` as the name its callers use, or point them at `parseJson`, whichever is the smaller diff. `rules.js` must still import only built-ins, and this adds no import.
- **`hooks/lib/detect.js:48`** and **`hooks/lib/deps.js:10`** call it. `deps.js` gains a `require('./rules')`. `rules.js` does not import `deps.js`, so there is no cycle.
- **The guard's notebook reader** (`hooks/potato-guard.js:46`) is another bare `JSON.parse` of a file on disk. Whether it belongs in this cycle is for the challenge. It is out of scope unless a reproduction shows a fail-open.

## Verification

- **Two tests,** each end to end through the real hooks, next to the existing tests in `tests/features.test.js:39` and `:58`:
  - **Detection:** a project with a BOM'd `package.json` whose `test` script fails. The Stop gate must block on `test`, and must not say "no checks detected".
  - **Dependencies:**
    - in gate mode, an Edit that adds a dependency to a BOM'd `package.json` must ask;
    - in strict mode, the same must be refused;
    - the Stop gate must name the dependency for a change made around the guard;
    - a BOM added in the same edit must also be caught.
- **On the old code,** each must fail. I will run them against `git show HEAD:` copies.
- **Mutation:** take the BOM strip out of `parseJson`, call bare `JSON.parse` again in `detect.js`, and do the same in `deps.js`. Each must be caught.
- **`npm run lint` and `npm test`.**
