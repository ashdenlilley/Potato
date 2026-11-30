'use strict';
// With gate.scope = "changed", a check that knows how runs only on what changed: the linter on the
// changed files, the tests related to them. The full command stays the default and is what CI runs.

const fs = require('fs');
const path = require('path');
const rules = require('./rules');
const { q } = require('./detect');

const MAX_FILES = 40;

function stem(file) {
  return path.posix.basename(file).replace(/\.[^.]+$/, '').replace(/\.(test|spec)$/, '').replace(/^test_|_test$/g, '');
}

// { run } to run a narrower command, { skip: true } when nothing this check covers changed,
// or null to fall back to the full command.
function plan(root, check, changed, testGlobs) {
  if (!check.scoped) return null;
  const cwd = check.cwd || '.';
  const inside = (p) => (cwd === '.' ? p : p.startsWith(cwd + '/') ? p.slice(cwd.length + 1) : null);
  const exts = check.scopedExts;
  const files = changed
    .filter((p) => inside(p) && fs.existsSync(path.join(root, p)))
    .filter((p) => !exts || exts.includes(path.extname(p).toLowerCase()));
  if (!files.length) return { skip: true };
  if (files.length > MAX_FILES) return null;
  let cmd = check.scoped;
  if (cmd.includes('{tests}')) {
    const all = (rules.listTracked(root) || [])
      .concat(changed)
      .filter((p) => inside(p) && rules.matchAny(p, testGlobs))
      .filter((p) => !exts || exts.includes(path.extname(p).toLowerCase())); // source files only: a compiled cache is not a test
    const tests = new Set();
    for (const f of files) {
      if (rules.matchAny(f, testGlobs)) {
        tests.add(f);
        continue;
      }
      const word = new RegExp(`(^|[._-])${stem(f).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([._-]|$)`);
      const related = all.filter((t) => word.test(path.posix.basename(t)));
      if (!related.length) return null; // a changed source file with no test of its own: only the full run is safe
      for (const t of related) tests.add(t);
    }
    cmd = cmd.split('{tests}').join([...tests].map((t) => q(inside(t))).join(' '));
  }
  cmd = cmd.split('{files}').join(files.map((f) => q(inside(f))).join(' '));
  cmd = cmd.split('{dirs}').join([...new Set(files.map((f) => './' + (path.posix.dirname(inside(f)) === '.' ? '' : path.posix.dirname(inside(f)))))].map(q).join(' '));
  return { run: cmd };
}

module.exports = { plan, stem };
