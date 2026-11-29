---
name: review
description: Get an independent read of the current change from a reviewer that did not write it, then turn each confirmed finding into a fix and a check. Use before finishing a large or risky change, when the potato gate asks for a review, or when the user asks for a potato review.
argument-hint: "[base ref, default: the session's starting point]"
license: MIT
---

The gate proves the change passes its checks. It cannot prove the checks were the right ones. An agent grading its own work skews positive, so the read comes from a fresh context.

1. Launch the `potato:reviewer` subagent with the Agent tool. Give it: the base to diff against (the argument, or the branch point from the default branch), one paragraph on what the change is meant to do, and nothing about how confident you are. Do not paste your reasoning; let it read the code.

2. When it reports, check each finding against the code yourself. A reviewer asked to find problems always finds something, so drop what is wrong or out of scope and say that you did.

3. For each confirmed blocker: fix the root cause, then ask the reviewer's question, "which layer would have caught this?", and put it there with `potato:promote`. A finding that is only fixed will be made again.

4. Stop again. The gate re-runs on the new tree.

Report to the user: findings confirmed and fixed, findings rejected and why, and what was promoted to which layer.
