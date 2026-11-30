# Finishing the 0.3.0 release

The release commit is on `main` and CI passed on it. Three steps could not be done from the cloud session that built it: pushing the tag, creating the GitHub release, and switching the default branch. The install through the marketplace manifest has also never been tested end to end.

Paste the prompt below into a Claude Code session on your own machine, in a clone of this repository, where `git` and `gh` are logged in as you.

```
Finish the 0.3.0 release of ashdenlilley/Potato. Use git and the gh CLI. Stop and
tell me if any step fails; do not work around a failure.

The release commit is 1a2f6e4f8dc222ea219bc03fd8d7f1b7220d39ed ("Release 0.3.0").

1. Fetch everything. Confirm that commit exists and is an ancestor of origin/main:
   git merge-base --is-ancestor 1a2f6e4f8dc222ea219bc03fd8d7f1b7220d39ed origin/main

2. Confirm CI passed on main:
   gh run list --branch main --limit 3
   Stop if the latest run is not a success.

3. Make main the default branch:
   gh repo edit ashdenlilley/Potato --default-branch main

4. Create the release and its tag on the release commit, using the 0.3.0 section
   of CHANGELOG.md as the notes (everything under "## 0.3.0" up to the next "## "
   heading or the end of the file). Write that section to a temp file, then:
   gh release create v0.3.0 --target 1a2f6e4f8dc222ea219bc03fd8d7f1b7220d39ed \
     --title "potato 0.3.0" --notes-file <temp file>

5. Verify: gh release view v0.3.0, and git ls-remote --tags origin shows v0.3.0
   pointing at 1a2f6e4.

6. Test the documented install in a fresh Claude Code session (tell me to run
   these myself if you cannot):
   /plugin marketplace add ashdenlilley/Potato
   /plugin install potato@potato
   Then start a session in any repository and confirm the first message context
   includes "POTATO MODE: gate" and that `potato status` runs.

7. Ask me before doing this one: the branch ml/inspiring-lamport-aa2du7-evals is
   fully merged. If I say yes, delete it on the remote. Leave
   ml/inspiring-lamport-aa2du7 alone unless I say otherwise.

Report what you did for each step and anything that did not match.
```

Notes:

- Step 6 is the one that has never been tested. If the marketplace install fails, look first at the `"source": "./"` entry in `.claude-plugin/marketplace.json`.
- Once the release exists, this file has done its job and can be deleted or rewritten as a general release checklist.
