# Contributing

The plugin has no dependencies and nothing to build. [AGENTS.md](AGENTS.md) is the short map that agents read; this page is the same ground for people.

## Set up

You need Node 18 or later to run the plugin and its tests, and Node 20.19 or later to run ESLint. Development packages live in `dev/`:

```
npm ci --prefix dev
```

Do not run `npm install` at the root. Claude Code installs the packages of a lockfile it finds beside the root `package.json` on every user's machine, so a test fails if one is committed there.

To try your checkout in a session: `claude --plugin-dir /path/to/Potato`. Adding the checkout as a marketplace installs the latest release instead, because that is what `marketplace.json` points at.

## Check a change

```
npm run lint
npm test
node cli/potato.js prose
claude plugin validate .
claude plugin test .
```

`npm test` runs the real hook scripts with real stdin. Some tests need `pytest` and `ruff` on PATH and skip without them. `claude plugin test .` runs the band's tests in `hooks/band.test.tsx`.

A change in behaviour comes with a test, and `tests/regressions.test.js` pins defects found in review. If you change `hooks/lib/rules.js`, move its `RUNNER` version too: it is copied into users' repositories, and a test tells you what to set.

CI runs the lint and the tests on Linux, macOS and Windows with Node 18 and 22. Lint runs on Node 22 only.

The evals start real Claude Code sessions and spend real tokens. See [evals/README.md](evals/README.md).

## Layout

```
.claude-plugin/   plugin.json, marketplace.json, the icon
hooks/            hooks.json, one script per event, band.tsx (the band above the prompt)
hooks/lib/        logic shared by the hooks and the command line tool
cli/              potato.js, the command line tool, run by path
skills/           potato, init, promote, audit, review, trim, tdd, summary, statusline
agents/           reviewer, trimmer, adversary, promoter
types/            what the band keeps between draws
docs/             reference for users
dev/              ESLint, its configuration and lockfile, the icon's source
tests/            node --test, including end-to-end runs of the hooks
evals/            live-session scenarios, graders and results
scripts/          release-notes.js and release-ref.js, used by the release job in CI
```

`README.md` is written for someone deciding whether to install. Reference detail goes in `docs/`. If a change alters what Potato runs, sends or stores, update that section of the README in the same change.

## Release

1. Set the new version in `package.json` and `.claude-plugin/plugin.json`. A test holds them equal.
2. Add a `## <version> (<date>)` entry to `CHANGELOG.md`. `node scripts/release-notes.js` prints the notes it would use.
3. Merge to `main`.

Once the tests pass there, CI tags `v<version>` and publishes the release with that entry as its notes. A version that is already released is left alone.

The job then commits one line to `main`: the release tag in `.claude-plugin/marketplace.json`, which is what people install. Until then they get the release before, so what is merged but not released reaches nobody. Do not edit that line by hand; CI fails if the tag does not exist. If `main` is ever protected, let the GitHub Actions app push to it, or make that one-line change in a pull request after each release (`node scripts/release-ref.js v<version>`). Pull `main` after a release before you push again.
