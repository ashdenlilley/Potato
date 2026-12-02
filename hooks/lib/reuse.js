'use strict';
// A green run counts once. `potato doctor` runs the gate's checks with the gate's own runner, environment
// and timeout; when the tree is the same before and after, it writes down which were green and on which
// tree. The gate does not run those again while the tree is still that one.
// Nothing is inferred from what a shell command looked like or how it exited: an earlier design did, and
// review showed three ways that let a red check through.

const path = require('path');
const rt = require('./runtime');

function file(root) {
  return path.join(rt.stateDir(root), 'doctor.json');
}

// green: [{ name, run }] that passed; fp: the tree's fingerprint, identical before and after the runs.
function record(root, fp, green) {
  rt.writeJson(file(root), { fp, at: Date.now(), checks: Object.fromEntries(green.map((c) => [c.name, c.run])) });
}

// Names of `checks` that doctor ran green, as the same command, on exactly the tree `fp`.
function green(root, fp, checks) {
  const r = rt.readJson(file(root), null);
  if (!r || !fp || r.fp !== fp || !r.checks) return new Set();
  return new Set(checks.filter((c) => r.checks[c.name] === c.run).map((c) => c.name));
}

module.exports = { record, green };
