---
name: promote
description: Turn a mistake or a human correction into the highest pyramid layer that will hold it, so it cannot happen again, then record it in the ledger. Use when the user corrects you, when potato reports an open correction (c-xxxxxx), when you notice yourself or another agent repeating a mistake, or when asked to make something a rule, a lint or a check.
argument-hint: "[correction id or description of the mistake]"
license: MIT
---

A correction that only lives in this conversation is lost when the session ends. A line added to CLAUDE.md is re-read on every task and still missed, or over-applied where it does not belong. Put the lesson where it enforces itself.

Start with `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" ledger open` to see open corrections, including any deferred to the backlog. Then, for each mistake:

When there is a backlog to clear (the project sets `ratchet.promote` to `later`), hand it to the `potato:promoter` subagent, which follows this same procedure on a smaller model, and check its report. For one correction made in this conversation, do it yourself:

## 1. State it precisely

Write one sentence: what was written, and what should have been written instead. If you cannot say what the wrong code looks like, you cannot check for it yet; look at the diff that prompted the correction.

## 2. Find the highest layer that holds it

Go down in order and stop at the first that works. Spend real effort on 1 and 2 before accepting 3 or 4.

**Layer 1, codebase: make it unwritable.**
- A type that cannot represent the bad state (branded IDs and units, discriminated unions instead of optional flags, non-empty types, `Result` instead of throw).
- An API that takes the decision away (one function that does it right; required parameters instead of defaults that are wrong half the time).
- Module boundaries the import graph enforces.
- Delete or fix the existing bad example. Agents copy what they find; one leftover workaround becomes fifty.

**Layer 2, static: make it fail the moment it is written.**
- The project's own linter when it can express the rule with structure: an ESLint `no-restricted-syntax` / `no-restricted-imports` entry or a custom rule, a Ruff rule selection, a clippy lint, `go vet` analyzers, a stricter compiler flag.
- A test, when the mistake is behavioural. Write it failing first, against the bad version.
- A potato rule when a pattern is enough. It gates new lines on edit, at the gate, and in CI:

  ```
  node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" rule add --id no-raw-fetch --pattern "\bfetch\(" --paths "src/**/*.ts" --except "src/lib/http/**" --message "Call the typed client in src/lib/http instead of fetch: it adds auth, retries and error mapping. Add an endpoint there if one is missing." --bad "await fetch(url)" --good "await http.get(url)"
  ```

  `--bad` and `--good` prove the pattern before it is saved. Rules only fail newly written lines, so files that still contain the old pattern need no `--except`; exempting them leaves exactly the files where the mistake gets copied unprotected. Use `--except` only for the place where the pattern is the right thing to write. Adding a linter rule to a config file edits protected config, so the human will be asked; a potato rule needs no approval because it can only tighten.

**Layer 3, verification: make a run prove it.**
A runtime assertion, an end-to-end or property test, a script that exercises the path and exits non-zero. Add it to `extraChecks` in `.potato/config.json` as a `verify` check so the gate runs it.

**Layer 4, prose: only for judgment.**
If it truly depends on context no check can see, write one line in the nearest relevant file (a skill or a scoped rules file before the root CLAUDE.md) and delete a weaker line to make room. You will have to say why no check could hold it.

**Layer 5, human.** Rare: something only a person can decide each time. Say so plainly.

## 3. Write the failure message for the next agent

The message is the only instruction the next agent gets at the moment it makes this mistake. Say what to do instead, where the right thing lives, and why. Point at the root cause, never at a way to silence the rule.

## 4. Prove the check works

See it fail on the bad version and pass on the good one: `--bad`/`--good` for a potato rule, a red-then-green run for a test or lint rule. A check you have not seen fail is a guess.

## 5. Stop the bleeding, then clean up

A new rule blocks new violations at once. If adding it reports a backlog, or the linter now flags old code, fix it in this change when it is small; otherwise list it (`node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" check --all`) and say so. Never suppress the old cases to get green.

## 6. Record it

```
node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" ledger resolve <id> --layer static --ref rule:no-raw-fetch --lesson "HTTP goes through the typed client, never raw fetch"
```

`--ref` must be a real file (`path` or `path:line`) or `rule:<id>`. `prose` and `human` also need `--why-not "<why no check can hold it>"`. For a lesson nobody corrected you on, use `ledger add` in place of `ledger resolve <id>`, with the same flags. If the flagged prompt was not a correction: `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" ledger dismiss <id>`.

Commit the check, the cleanup and the ledger entry together.
