---
name: statusline
description: Turn on the potato status line, which shows the mode, the last gate result, session cost and context, open corrections, the share of lessons held by checks, and open debt. Use only when the user asks to set up, enable, change or remove the potato status line.
disable-model-invocation: true
license: MIT
---

The status line is a user setting, so change it only because the user asked, and show them the change.

1. Find the launcher. Potato writes it at session start to `potato/statusline.js` inside the Claude config directory (`$CLAUDE_CONFIG_DIR`, default `~/.claude`). Confirm the file exists; if it does not, the plugin has not started a session yet, so say that and stop.

2. Read the user's `settings.json` in that same directory and look at `statusLine`.
   - **None set:** add

     ```json
     "statusLine": { "type": "command", "command": "node ~/.claude/potato/statusline.js" }
     ```

     using the real config directory path if it is not the default.
   - **One already set:** show it and ask whether to replace it or keep both. To keep both, run theirs first and potato second in one command (each program's output is its own row): `<their command>; node ~/.claude/potato/statusline.js`.
   - **Asked to remove it:** delete the potato command and leave anything else as it was.

3. Tell the user what it shows, for example `potato gate · ✓ green 2m · $4.12 · ctx 41% · potato +1.3k −12.0k folded tok · 1 correction open · 71% in checks · 2 debt` (cost and context are Claude Code's figures; the potato figures are what it added to the context and kept out of it), and that it appears in the terminal and desktop app, not in cloud sessions. The band above the prompt shows the same facts without any setting; `/potato-band` hides or shows it.

Do not touch any other setting.
