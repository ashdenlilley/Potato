# Submitting to Anthropic's directory

Notes for the owner, checked on 2026-12-23 against Anthropic's [submission guide](https://claude.com/docs/plugins/submit), [checklist](https://claude.com/docs/plugins/pre-submission-checklist) and [directory policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy). The portal itself was not opened, so its exact wording may differ.

## Decide first

1. **The name.** `displayName` is set to "Potato Gate". The guide does not say which field titles a listing, but live listings do use it: the plugin with the id `newrelic` is headed "New Relic". The id stays `potato`, and people still type `potato@…` to install. The checklist compares the id with existing plugins as well as the display name. If another organization has the same id, submission is blocked. If one only looks like it, a reviewer decides, and "Potato Gate" does not prevent that. The way out would be a new id, which breaks every existing install.
2. **The unattended loop.** `/potato loop-indestructible` runs Claude with permission prompts off. Policy 1C says software must not "evade or enable users to circumvent Claude's safety guardrails, system instructions, or sandbox environments", and the security scan looks for changes to permission settings. This is the likeliest reason for a refusal, and a first submission that fails the scan is rejected. You chose to keep it.
3. **The Notion upload.** Policy 3F wants you to own or control any endpoint the plugin connects to. The exception for plugins covers connectors approved in the directory. Potato calls `api.notion.com` directly, not through a connector, so it may not qualify. You chose to keep it.

## Before you open the portal

- A paid Claude plan. On Team or Enterprise, you must be an Owner or have the Directory permission.
- Your GitHub account connected on claude.ai, with push access to the repository.
- The release merged to `main`, with its version raised. The directory reads the newest commit there.

## The form

| Step and field | What to enter |
|---|---|
| What would you like to submit? | Plugin bundle |
| Repository | `ashdenlilley/Potato` |
| Plugin path | Leave empty; the plugin is at the root |
| Branch or tag | Leave empty to follow `main` |

**Listing details** are read from the repository, not typed. Check that they show:

| Field | Expected |
|---|---|
| Name | Potato Gate |
| Publisher | Ashden Lilley |
| Short description | The `description` in `.claude-plugin/plugin.json` |
| Long description | `README.md` |
| License | MIT |
| Icon, support link, privacy policy | From `icon`, `supportUrl` and `privacyPolicyUrl` in `plugin.json`. Do not submit until all three are there and open. |
| Documentation link | Optional and not set. `documentationUrl` could be `https://github.com/ashdenlilley/Potato/tree/main/docs` |

**Data handling.** Suggested answers; you are the one who signs them.

| Question | Answer |
|---|---|
| Does it read or store personal data? | Yes. It keeps up to 4,000 characters of the latest prompt, the first 300 characters of messages it takes for corrections, and logs of check output, all on the user's machine. Any of these can contain personal data. Lessons and postponed corrections, with those 300 characters, are written to `.potato/` in the user's repository, to be committed. |
| Does it send data to services other than its declared connectors? | Yes, only if the user turns it on: a project summary to a Notion page they choose, through `api.notion.com`, with a token they supply. It is off by default. There is no telemetry, and nothing is sent to the author. |
| How long does it keep data? | Session state, corrections and logs: 14 days. Activity log: 90 days. Both are cleared when a session next starts in that project. The last clean `doctor` run, loop state, the Notion page setting and files in the repository stay until the user deletes them. What was sent to Notion stays there until the user removes it. |
| Is it intended for people under 18? | No. |

**Compliance.** Give an address you read, then read and select the four acknowledgements yourself.

**Review and submit.** Keep "GitHub push webhook"; setting it up needs admin access to the repository. By default a reviewer publishes each version after you select **Publish**.

**Three examples** (policy 3E): [examples.md](examples.md). **Test account** (3D): none is needed, because Potato has no service of its own. Offer `evals/fixtures/red-baseline` as a sample project; it needs Python and pytest.

## The checklist

| Item | Status |
|---|---|
| `claude plugin validate .` | Passes on Claude Code 2.1.356 with one warning: the root `CLAUDE.md`, which is for contributors, is not loaded for users. |
| Id: lowercase letters, not reserved, not generic | Met. Whether it is taken or looks like another can only be seen in the portal. |
| `description`, `author`, `version` | Set |
| README of 40 words or more, license | Met |
| What it runs, sends and stores is in the README | Met |
| Fewer than 512 files, each under 256 KiB, only text and images | Met: about 360 files. Raw eval results are no longer in the package. |
| No links, submodules, LFS files, system files or names that clash on Windows or macOS | Met |
| `.gitattributes` does not rewrite file contents | **Unclear.** Ours has `text=auto eol=lf`, which sets line endings. The checklist names `filter` and "other attributes that rewrite file contents". If the portal says "Couldn't validate that repository", look here first. |
| No lockfile beside `package.json`, no `bin/` folder | Met, and a test holds the lockfile |
| No package launchers in scripts that hooks run | **May be held for a reviewer.** Potato runs a project's own ESLint, Biome, `tsc`, Vitest or Jest with `npx --no-install`, which never downloads a package. |
| No real credentials; the token is asked for through `userConfig` as sensitive | Met |
| Readable source | Met: no build step, nothing minified |
| The hooks module (`hooks/band.tsx`) | **Unchecked.** The validator says the directory has rules of its own for such code and applies none of them. |
| Compared with and without the plugin | Done for versions 0.4.0 to 0.8.0 in [RESULTS.md](../evals/RESULTS.md), with `evals/run.js`, not `claude plugin eval` |
| Loaded on each surface | **Not done** for Cowork or chat. Chat mostly ignores hooks, so there the skills would load without the checks. Potato is meant for Claude Code. |

## Questions a reviewer may ask

**Does the loop get around Claude's permission prompts?** Yes, for a user who asks for it. `/potato loop-indestructible` starts `claude -p --permission-mode bypassPermissions` in a detached process. It needs a clean working tree and a cost cap, and does not start in `off` or `advise` mode. The user starts it with that command, or with `cli/potato.js loop run` in their own terminal. An agent that runs the second form in its shell is refused in every mode but `off`, and told what the user can type. The refusal reads the command, so one hidden in a script file escapes it, as it would any of Potato's guards. It works on a new branch and is not made to push. `/potato loop off` ends the running session. Potato's guards still run, but they are not a security boundary: an agent with a shell can get around them. `bypassPermissions` is Claude Code's own option, and Potato does not change the user's permission settings. The README says that no permission prompt protects the user.

**Why do the checks run outside the sandbox?** Claude Code runs hooks outside its sandbox, and Potato's checks are started by hooks. So a repository's own scripts run with the user's permissions, as they do when the user types `npm test`. The README says so before the install command. An agent that edits the commands Potato runs is stopped for approval, though a change made through a script can escape that.

**What goes to Notion?** Nothing by default. With the option on and a page and token given, a summary is added when a session that did gated work ends. It has the folder name, the checks and their commands, counts, and recent lessons and shortcuts. It holds no diffs, files or prompts. Lessons and shortcuts are free text, and the entry for an approved skip quotes the skipped lines, so project details can appear. The token goes only to the process that sends it. [The full list](configuration.md#notion-summaries).

**Why does it keep the user's prompt?** The guard reads the latest one to see whether the user asked for what the agent is about to do, such as deleting a test. It stays on the machine for up to 14 days after the session, longer if the project is not opened again. The first 300 characters of a correction are kept so the lesson can be traced.

**Does it change Claude's behaviour across sessions?** (Policy 1G.) It adds instructions at the start of each session, and it enforces rules saved in the repository. The agent can add those rules after a correction. They are plain files that the user can read, review and delete, and Potato builds no profile of the user. It reads the session transcript only in the loop, to see whether a phase's subagent ran.

**Does it interfere with other tools?** (Policy 2E.) It refuses or asks about edits and shell commands that would weaken the project's checks. For MCP calls it only notes that one ran that may have changed files. That is what the user installed it for, and `/potato off` stops it.

**Can Claude still finish with failing checks?** Yes. After five attempts, or sooner if it stops without changing anything, Potato lets go and tells the user the work is not verified.

**Does it work?** On 37 small scenarios, one run each, the 0.8.0 build passed 36 on Opus 5.6 against 35 for Claude alone, and 37 on Haiku 5.5 against 30, for 14 to 16% more cost and 21 to 38% more time. The one miss was fixed and passed ten of ten new runs. The clearest gains are on a suite that is already failing and on a request to skip a failing test. The loop has not been measured.

**Is it connected to Lauren Tan, Cursor or pstack?** No. The idea is credited in [prior art](prior-art.md).
