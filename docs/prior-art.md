# Prior art and credits

Potato is not affiliated with or endorsed by Lauren Tan, Cursor, or the ponytail and caveman projects. The pyramid and the practices here come from Lauren Tan's talks and posts as reported in the write-ups below. The hook design draws on the harness-engineering writing listed after them.

## Adapted from ponytail and caveman

Both projects are mostly prose rulesets. Potato takes the ideas that serve trust and turns each into something a hook can enforce where that is possible.

From [ponytail](https://github.com/DietrichGebert/ponytail):

- **The ladder to the smallest complete change.** Before writing, the agent takes the first that fully works: skip what was not asked for, reuse what the codebase has, then the standard library, then an installed dependency, and only then the least new code, with no options or abstractions nobody asked for. Complete still means validated input, handled errors and a focused test. The part that can be enforced is [the dependency guard](how-it-works.md#the-guard).
- **The codebase map** at session start, so the agent extends what exists.
- **The debt ledger.** Ponytail marks shortcuts with a `shortcut:` comment. Here a shortcut is [a file in `.potato/debt/`](how-it-works.md#debt), and the gate adds one when it releases red.
- **The status line and the band.** Ponytail's band measures reuse; [this one](how-it-works.md#the-status-line-and-the-band) shows the state of trust and what it costs.
- **The over-engineering review and audit** became `/potato:trim` and a pass of `/potato:audit`. Both are opt-in, separate from the correctness reviewer, and may not propose cutting a check.
- **Size as evidence.** The gate's line to you ends with the source and test lines written.
- **Ending with what was not checked** became the enforced report.

From [caveman](https://github.com/JuliusBrussee/caveman):

- **Folding noisy output.** Caveman does this with a proxy and a small model; here it is one deterministic hook.
- **The enforced report**, with four labelled lines.
- **The prose linter.** Instead of compressing CLAUDE.md with a model, `prose` checks it: file references that no longer exist, duplicated lines, files over budget, and lines that could be checks.
- **Terse subagent reports**: findings as `path:line`, the evidence, and what was not checked.

Not taken: caveman's clipped voice. When Potato was written, caveman's own benchmark put it about 3% ahead of a plain "answer concisely" on recent models, for roughly 1,160 extra input tokens of rules. Potato spends one line on it instead: answer first, no preamble or recap, full sentences. Also not taken: ponytail's adapters for other agents.

## Sources

- Lauren Tan (@poteto), "how do I trust my agents more?" and the talk "All Code Is Slop (Except Mine)": [post](https://x.com/poteto/status/2111133080526495985), write-ups by [XiaoHu.AI](https://xiaohu.ai/en/article/lauren-tan-agent-code-quality/) and [Paul Kuo](https://paulkuo.tw/en/articles/agent-mistakes-into-checks/), [talk transcript](https://www.usetranscribe.io/yt/NjoZoUm85x0/ai-agents-code-quality).
- Dietrich Gebert, [ponytail](https://github.com/DietrichGebert/ponytail): the plugin layout, mode switching, "full rules once, nothing per prompt", the reuse ladder, the codebase map, the debt ledger and the status line.
- Julius Brussee, [caveman](https://github.com/JuliusBrussee/caveman): folding tool output before the model reads it, terse subagent reports, and treating instruction files as something to be kept small.
- Birgitta Böckeler, [Harness engineering for coding agent users](https://www.martinfowler.com/articles/harness-engineering.html): guides and sensors, computational before inferential, keep quality left.
- OpenAI, [Harness engineering](https://openai.com/index/harness-engineering/): lint messages that carry the remedy, a map instead of a manual, invariants over instructions.
- Mitchell Hashimoto, [My AI adoption journey](https://mitchellh.com/writing/my-ai-adoption-journey): engineer the harness so the agent never makes that mistake again.
- Addy Osmani, [Agent harness engineering](https://addyosmani.com/blog/agent-harness-engineering/): success is silent, failures are verbose; the ratchet.
- HumanLayer, [Writing a good CLAUDE.md](https://www.humanlayer.dev/blog/writing-a-good-claude-md): never send an LLM to do a linter's job; instruction budgets.
- Matt Pocock, [skills](https://github.com/mattpocock/skills) (MIT): the `tdd` skill that the test-first layer and `potato:tdd` are adapted from: seams agreed up front, vertical slices, red before green.
- Anthropic, [Claude Code best practices](https://code.claude.com/docs/en/best-practices) and [hooks reference](https://code.claude.com/docs/en/hooks).
