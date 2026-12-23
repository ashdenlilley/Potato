# Privacy

Potato runs on your own computer. It has no server, no account and no telemetry, and its author receives nothing from it.

## What it sends

- **To Notion, only if you switch it on.** Publishing project summaries is off by default. When you turn it on and give a page and a token, a summary is added to that page when a session that ran the gate or logged a correction ends. It holds the project's folder name, the date, your check commands, counts of what Potato did, and your last eight lessons and debt entries. It holds no source files and no prompts, but a lesson or debt entry is free text. [The full list](docs/configuration.md#notion-summaries). `/potato:summary` publishes the same thing through your own Notion connector when you ask for it. Notion's privacy policy covers what it then holds.
- **To Claude, through your own Claude Code.** What Potato tells the agent, such as failing check output, a map of your repository's folders and the text of a correction, becomes part of your Claude Code session. The review commands and the loop use Claude in the same way. It goes to the model provider you set up, under your own account and its terms.

Potato itself contacts no other service. The lint, type and test commands it runs are your project's own, and may use the network.

## What it stores on your computer

In `~/.claude/potato/`, which on Linux and macOS only your account can read:

| What | Kept for |
|---|---|
| Session state, with up to 4,000 characters of your latest prompt | 14 days |
| Open corrections, with the first 300 characters of your message | Until resolved, at most 14 days |
| Output of failed checks, and long command output with its command | 14 days |
| An activity log: gate results, refusals with the file or package concerned, corrections | 90 days |
| The last health check, the Notion page address, the loop's goal, state and log, a status line launcher | Until you delete them |

Old entries are removed when a Claude Code session starts, so they stay longer if you stop using it. Command and check output is kept as it was printed, so a secret printed there is in the log until then. When Claude Code gives a session a scratch folder, long command output goes there instead and Claude Code decides how long it stays.

The Notion token is kept by Claude Code in its credential store, not by Potato.

## What it stores in your repository

`.potato/` holds settings, rules, lessons, postponed corrections, shortcuts on record and loop notes. A lesson or postponed correction includes the first 300 characters of the message that corrected the agent. These files are meant to be committed, so whoever can read your repository can read them.

## Delete it

Uninstall the plugin, then delete `~/.claude/potato/` and, if you like, `.potato/` in your repositories. Delete summaries in Notion yourself.

## Questions

Open an issue at <https://github.com/ashdenlilley/Potato/issues>. Issues are public, so leave out anything private.
