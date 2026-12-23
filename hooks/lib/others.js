'use strict';
// Several sessions can have one folder open, and git does not say which of them changed a file. What can be told is
// whether this session could have changed anything: it edited nothing, and ran nothing that might write. Only then is
// the work somebody else's. Once a session has changed one file it answers for the whole tree, because the checks run
// on the tree and a red one cannot be split between two sessions.

const fs = require('fs');
const path = require('path');
const rt = require('./runtime');
const git = require('./git');
const shell = require('./shell');

// A session that crashed never says that it ended, so one with no sign of life for this long is taken to be gone.
const OPEN_MS = 4 * 3600 * 1000;

const mtime = (file) => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};
const stamp = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '1\n');
};

// Before a command or an MCP tool runs. Anything not known to only read counts as a possible write, in every tree of
// the session, since a command can reach into another one.
function noteCommand(root, sid, tool, ti) {
  if (/^(Bash|PowerShell|Monitor)$/.test(tool) ? shell.readOnly(ti.command || '', { powershell: tool === 'PowerShell' }) : !/^mcp__/.test(tool)) return;
  stamp(rt.sidecar(rt.homeRoot(root), sid, 'wrote'));
}

function ended(root, sid) {
  if (rt.loadSession(root, sid)) stamp(rt.sidecar(root, sid, 'ended'));
}

// The files other open sessions changed here, when this one can have changed none; otherwise null.
function theirs(root, sid, state) {
  const home = rt.homeRoot(root);
  // `watched` is missing in a session that began under a version that did not note its commands.
  if (!(rt.loadSession(home, sid) || {}).watched || rt.readTouched(root, sid).length || mtime(rt.sidecar(home, sid, 'wrote'))) return null;
  const own = rt.sidecar(root, sid, 'json');
  const others = fs
    .readdirSync(path.dirname(own))
    .filter((n) => /^[\w-]+\.json$/.test(n) && n !== path.basename(own))
    .map((n) => n.slice(0, -5))
    .map((id) => ({ id, wrote: mtime(rt.sidecar((rt.loadSession(root, id) || {}).home || root, id, 'wrote')), touched: rt.readTouched(root, id) }))
    .filter(({ id, wrote, touched }) => {
      const seen = Math.max(wrote, mtime(rt.sidecar(root, id, 'json')), mtime(rt.sidecar(root, id, 'touched')));
      return (wrote || touched.length) && Date.now() - seen < OPEN_MS && mtime(rt.sidecar(root, id, 'ended')) < seen;
    });
  if (!others.length) return null;
  const files = git.sessionChanges(root, state, []).map((c) => c.path);
  return files.length && others.some((o) => o.wrote || files.some((f) => o.touched.includes(f))) ? files : null;
}

module.exports = { noteCommand, ended, theirs };
