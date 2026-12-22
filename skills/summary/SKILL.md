---
name: summary
description: Produce the potato project summary (where lessons live in the pyramid, what gates the work, gate and guard activity) and, if the user opted in, publish it to Notion. Use when asked for a potato summary, a project summary, a trust or harness report, or to send the summary to Notion.
disable-model-invocation: true
license: MIT
---

1. Run `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" summary` and show the user the result, briefly: the share of lessons held by code or checks, the gaps, open debt, and gate activity. Activity counts are local to this machine; the ledger is the shared record.

2. Publishing to Notion is opt-in. Publish only if the user asked for it in this request or has turned on "Publish project summaries to Notion" in the plugin options (`/plugin` then configure potato).
   - With a Notion integration token configured in the plugin options, the summary is appended automatically when a session that did gated work ends. That token is given to Potato's hooks only, so you cannot publish with it. Never ask for it, look for it, or use another Notion token from the environment.
   - To publish now, use a Notion connector available in this session: append the markdown from step 1 to the user's project page, as a dated section. `node "${CLAUDE_PLUGIN_ROOT}/cli/potato.js" summary --publish` names the configured page when it reports that it has no token. Ask which page if it names none. Do not create a new page each time.
   - If there is no connector, say so and stop. Never paste the summary to any other service.

3. End with the one highest-leverage gap from the summary and the command that would close it.
