# potato

A Claude Code hook plugin. README.md says what it does, for someone deciding whether to install; docs/ is the reference and CONTRIBUTING.md the development notes. This file is only the map.

- `hooks/hooks.json` wires events to one script each in `hooks/`. Shared logic is in `hooks/lib/`, used by both the hooks and the CLI in `cli/potato.js`. The CLI is not on PATH: a message that names a command gets it from `hooks/lib/command.js`, a skill or agent spells it with `${CLAUDE_PLUGIN_ROOT}`.
- `hooks/lib/rules.js` is copied into user repositories by `potato init` as their CI runner, which is why it imports nothing but Node built-ins (a test holds that).
- `hooks/band.tsx` is the one file that is not CommonJS: a hooks module the engine loads to draw the band above the prompt. It computes nothing; it draws what `potato-statusline.js --json` prints. `types/index.d.ts` is its state contract, and `claude plugin test .` runs `hooks/band.test.tsx`.
- `skills/` and `agents/` are prose shipped to users. Keep them short; a behaviour that can be enforced in a hook belongs in the hook.
- `dev/` holds what only contributors need: ESLint, its config and lockfile (`npm ci --prefix dev`), and the icon's source. A lockfile beside the root `package.json` would be installed on every user's machine, so run no `npm install` at the root (a test holds that none is committed).
- Zero runtime dependencies. Node 18+. CommonJS.

Release: bump the version in `package.json` and `.claude-plugin/plugin.json` together and add a `CHANGELOG.md` entry; CI publishes it from `main` (a test holds both) and then moves the tag in `.claude-plugin/marketplace.json`, which nobody edits by hand.

Checks: `npm run lint`, `npm test`, `node cli/potato.js prose`, `claude plugin validate .`, `claude plugin test .`. Each hook is tested end to end in `tests/` by running the real script with real stdin; a behaviour change comes with one. `tests/regressions.test.js` pins defects found in review.

Hooks fail open, fast and visibly: a crash exits 0 and tells the human its checks did not run.
