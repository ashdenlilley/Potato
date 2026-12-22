---
name: trim
description: Review the current change for code that does not need to exist and cut it, keeping every check green. Finds unrequested features, single-use abstractions, reimplemented helpers, speculative options and avoidable dependencies. Use when asked to trim, simplify, shrink or de-bloat a change, to check for over-engineering, or before sending a large diff for review.
argument-hint: "[base ref, default: uncommitted changes]"
license: MIT
---

Less code is cheaper to review and leaves less for the next agent to copy. This is a separate pass from correctness review: it asks only "does this need to exist?".

1. Run `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" size` (add `--base <ref>` to measure a branch) and note the numbers.

2. Launch the `potato:trimmer` subagent with the base to diff against and the original request in the user's words. It is read-only and reports a list of cuts with the lines each saves.

3. Check each proposed cut against the code yourself. Reject any that would remove validation, error handling, a security or permission check, accessibility, or a test of real logic, and any you cannot show is unused. A smaller diff that drops a guard is not an improvement.

4. Apply the cuts you accepted, largest first. Prefer deleting to rewriting. Do not add anything while trimming.

5. Stop. The gate re-runs the checks on the trimmed tree; if something goes red, the cut was wrong, so restore it.

Report: lines before and after from the same command, the cuts applied, and the cuts rejected with the reason.

If a cut reveals a pattern (the same unneeded abstraction keeps appearing), that is a lesson for the ratchet: `potato:promote` can turn it into a rule.
