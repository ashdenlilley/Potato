---
name: summary
description: Produce the potato project summary (where lessons live in the pyramid, what gates the work, gate and guard activity) and, if the user opted in, publish it to Notion. Use when asked for a potato summary, a project summary, a trust or harness report, or to send the summary to Notion.
disable-model-invocation: true
license: MIT
---

1. Run `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" summary` and show the user the result, briefly: the share of lessons held by code or checks, the gaps, open debt, and gate activity. Activity counts are local to this machine; the ledger is the shared record.

2. Publishing to Notion is opt-in. Publish only if the user asked for it in this request or has turned on "Publish project summaries to Notion" in the plugin options (`/plugin` then configure potato).
   - With a Notion integration token configured in the plugin options, the summary is appended automatically when a session that did gated work ends. To publish now, run `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" summary --publish` (add `--page <url>` to target a specific page).
   - If that reports no token and a Notion connector is available in this session, append the markdown from step 1 to the user's project page with the connector, as a dated section. Ask which page if none is configured. Do not create a new page each time.
   - If neither is available, say so and stop. Never paste the summary to any other service.

3. End with the one highest-leverage gap from the summary and the command that would close it.
