---
name: init
description: Set a project up for potato. Creates .potato/, confirms the lint, type and test commands the gate will run, gets the baseline green, and wires the rules into CI. Use when potato reports no checks detected, when starting on a new repository, or when the user asks to set up or configure potato.
license: MIT
---

Set this project up so an agent can be held to its checks. Do each step and show the evidence.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" init`. It creates `.potato/config.json`, `.potato/rules.json` and `.potato/check.js` (the same rule runner, vendored so CI and people without the plugin run identical rules), and prints the gate it detected.

2. Compare the detected gate with how this project is really checked. Read the CI workflow, the package scripts, the Makefile or justfile. If detection missed or mis-guessed a command, pin the real ones in `.potato/config.json`:

   ```json
   {
     "checks": [
       { "name": "lint", "kind": "lint", "run": "pnpm lint" },
       { "name": "types", "kind": "types", "run": "pnpm typecheck" },
       { "name": "unit", "kind": "test", "run": "pnpm test", "timeout": 600 }
     ],
     "extraChecks": [
       { "name": "e2e", "kind": "verify", "run": "pnpm e2e --reporter=line" }
     ]
   }
   ```

   `checks` replaces detection; `extraChecks` adds to it. Kinds run cheapest first: `lint` and `types`, then `test`, then `verify`. Use `cwd` for a sub-package. Prefer commands that are quiet on success and exit non-zero on failure. The config file is protected, because the hooks run its commands outside the sandbox: the human will be asked to approve the edit. Always let step 1 create it; writing it by hand asks as well.

3. Add at least one `verify` check if the project has any way to prove it runs: an end-to-end suite, a smoke script, a build plus boot. If none exists, say so; that is the largest gap in the pyramid.

4. Run `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" doctor`. It runs every check once. If anything is red, stop and report it: agents are gated on these, so a red baseline blocks every task. Fix it if it is small and clearly in scope, otherwise list what is failing and ask. Then run `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" doctor --rules`: it prints a `rule gap:` line for each useful lint rule the project's linter has switched off. Offer them to the user and turn on the ones they accept in the linter's own config; do not turn any on unasked.

5. Wire the rules into CI by adding a step to the existing workflow (ask before editing a workflow file):

   ```yaml
   - run: node .potato/check.js --base origin/${{ github.base_ref || 'main' }}
   ```

   The checkout needs history for the base (`fetch-depth: 0`).

   Confirm CI also runs the **whole** test suite. By default the gate runs the whole suite once per session and after that only the tests related to what changed, so CI is where a later break in an unrelated module gets caught. If nothing runs the full suite, either add it to CI or set `"gate": { "scope": "full" }`, and say which you did.

6. Run `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" prose`. Fix dead references and duplicates in the instruction files now; list the lines it flags as checkable for a later `potato:promote` pass.

7. Report: the gate (each command and its time from doctor), the gaps that remain, and that `.potato/` should be committed so teammates and cloud agents share it.

Do not write project rules into CLAUDE.md as part of setup. If a convention matters, it goes in as a check (`potato:promote`).
