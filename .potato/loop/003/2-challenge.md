# Challenge: a typo in .potato/config.json silently drops the project's checks and mode

The potato:adversary subagent reproduced every case and could not refute the defect. Its probe of today's `loadConfig` found:

- `null` throws.
- `[]`, `"x"`, `{"gate":"x"}`, `{"mode":"strcit"}`, `{"mode":"Strict"}` and `{"checks":{}}` all return `error: null`, with mode `gate`.
- A file that starts with a byte-order mark is reported as not valid JSON.

The note's line references all check out. The plan survives with five changes.

## Objections

1. **Validating `extraChecks` would drop a check that runs today.** **Held.** `hooks/lib/detect.js:214` does `.concat(cfg.extraChecks || [])`, so a single check object written without brackets runs today, and the adversary confirmed it. A single object in `checks`, `extraChecks` or `onEdit` becomes a list of one. Only other shapes (a string, a number, an object that is not a check) are errors. Nothing inside the sections is validated, so `gate.nonCode`, `guard.dependencies: "allow"`, `ratchet.promote` and a string `guard.protected` keep working. `potato init` (`bin/potato:204`), `README.md:160-181` and `skills/init/SKILL.md:14-23` all pass.
2. **The doctor test as written passes today.** **Held.** Today doctor already exits 1 on the reproduction's fixture, with "no checks detected … config.json". The test fixture auto-detects a green check, so doctor says "All green" today. The test asserts the new wording, that the checks were potato's defaults, and a non-zero exit.
3. **The loop driver stays silent and loses its cost cap.** **Held.** `hooks/lib/loop.js:443-444` reloads config every session. Today a `null` config throws there and the driver dies, which fails closed. After the change it would run with `maxCost: 0`, no cap. Fix: when `cfg.error` is set, the driver ends the loop and says why in `loop.log`. A fragile loop gets the gate's message through `afterGate`, as cycle 2 checked.
4. **The wording, and a claim about who sees it.** **Held.**
   - The note's "only two places" missed the `/potato` status command (`hooks/potato-prompt.js:57`), which also goes through the agent. The problem stands: none of these reach the human without someone asking.
   - Messages separate "cannot be read" (for example `EISDIR`) from "is not valid JSON".
   - The gate's message does not claim the mode is the default when `POTATO_MODE` is set.
   - An invalid `POTATO_MODE` falling back to `gate` is the same silent pattern, but it is out of scope.
5. **There are earlier places to catch it: the guard and SessionStart.** **Partly held, skipped.** A parse check in the guard on edits to `.potato/config.json` would stop a typo the agent writes. A human editing by hand bypasses the guard, and that is the realistic route. A SessionStart `systemMessage` would reach the human sooner, but no hook emits one today and nobody has confirmed Claude Code shows it, so it is not done here. Both are recorded as follow-ups.
6. **Reuse the BOM helper.** **Held.** `rules.parseRules` (`hooks/lib/rules.js`) already strips the BOM. `runtime.js` requires it; `rules.js` imports only built-ins, so there is no cycle.
7. **Doctor's exit code breaks something.** **Not held.** Every doctor exit-code assertion in the tests uses a valid config. The init skill already says to stop on red. `reuse.record` runs before `fail` and stays consistent. The error must print before the early `fail` at `bin/potato:114`.
8. **Cost and noise.** **Not held.** The checks are a few `typeof` calls. `cfg.error` surfaces only through `instructions.status` and, after this change, the gate once per session and doctor.
9. **Side finding: `tests/regressions.test.js:41-48` cannot fail.** **Noted.** It makes `config.json` a directory, and today nothing crashes and nothing prints, so `if (r.json)` skips the assertion. After this change the gate prints the config message, so the test's assertion runs. It is left as it is: it still passes, and now it checks something.
10. **Which proposed tests fail today.** The `cfg.error` assertions, the BOM case, the end-to-end Stop message and the `null` no-crash cases all fail today. The "keeps strict" and "does not throw" cases count only together with the `cfg.error` assertions.

## The plan that survives

1. **`hooks/lib/runtime.js` `loadConfig`** never throws. It reads the file through `rules.parseRules` and reports these, using the default for the part concerned:
   - the file cannot be read (any error but ENOENT);
   - it is not valid JSON;
   - the top level is not a plain object (all defaults);
   - a section (`gate`, `ratchet`, `guard`, `prose`, `review`, `report`, `shrink`, `map`, `loop`) is not a plain object;
   - `mode` is not one of `off|advise|gate|strict`;
   - `checks`, `extraChecks` or `onEdit` is something other than a list, a single check object (wrapped in a list), or `null` where `null` is the default.

   It joins every message into `cfg.error`, naming `.potato/config.json`. The rest of the file still applies.
2. **`hooks/potato-gate.js`:** `unreadRules()` becomes `unreadConfig()`. It covers `cfg.error` and the rules error, each once per session on any result except `off`, and never blocks. The config message: `potato: .potato/config.json: <problems>. Until it is fixed, potato uses its defaults for those settings.`
3. **`bin/potato` `cmdDoctor`** prints `cfg.error` before anything else, including the "no checks" `fail`. If the checks then run green, it still exits 1, saying they were potato's defaults rather than the project's settings.
4. **`hooks/lib/loop.js` `driveLocked`:** when `cfg.error` is set after a session, end the loop with the error as the reason, and record it in `loop.log` through `end()`.
5. **CHANGELOG 0.6.4** and the version bump.

## Verification

- **`tests/settings.test.js` (`loadConfig`):**
  - `null`, `[]`, `"x"`, `{"gate":"x"}`, `{"mode":"strcit"}` and `{"checks":"npm test"}` do not throw, and `cfg.error` names each one.
  - `{"mode":"strict","gate":"x"}` keeps `strict` and reports `gate`.
  - A single-object `extraChecks` stays a list of one with no error.
  - A BOM file loads clean. A directory gives "cannot be read".
- **Gate end to end:**
  - A trailing comma: the Stop `systemMessage` names `.potato/config.json` once per session.
  - `null`: SessionStart and Stop do not crash.
- **Doctor:** a broken config with an auto-detected green check (a `package.json` whose test script passes) exits non-zero and says the defaults were used. Today it says "All green".
- **Loop:** the driver with a stand-in session ends the loop when `config.json` is broken, following the existing driver tests in `tests/loop.test.js`.
- **Old code:** stash the source and confirm the new tests fail.
- **Suite:** `npm run lint`, `npm test`.
- **Reproduction:** re-run it.
