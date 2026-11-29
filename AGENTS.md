# potato

A Claude Code hook plugin. README.md explains what it does and why; this file is only the map.

- `hooks/hooks.json` wires events to one script each in `hooks/`. Shared logic is in `hooks/lib/`, used by both the hooks and the CLI in `bin/potato`.
- `hooks/lib/rules.js` must stay self-contained (Node built-ins only): `potato init` copies it into user repositories as `.potato/check.js`.
- `skills/` and `agents/` are prose shipped to users. Keep them short; if a behaviour can be enforced in a hook, enforce it there instead.
- Zero runtime dependencies. Node 18+. CommonJS.

Checks: `npm run lint`, `npm test`, `claude plugin validate .`. Every hook has an end-to-end test in `tests/hooks.test.js` that runs the real script with real stdin; a behaviour change needs one.

Hooks must fail open and fast: a crash exits 0 with a message on stderr, and nothing on the per-edit path may take seconds.
