'use strict';
// A bug that a test already catches needs no new test: that test, red before the work and green after it, is the one
// the rule asks for. What counts as "before" is the whole point. A red suite is evidence only while the session has
// changed nothing that could have turned it red, so breaking code and then mending it never counts, and one green
// gate uses the evidence up. There are two sources: the run at session start (gate.preexisting "report"), and a test
// run in the shell whose output names a failing test. A shell run is never taken as proof that something passes
// (lib/reuse.js says why); here a wrong guess costs one test too few, on a suite the gate itself has seen green.

const fs = require('fs');
const rt = require('./runtime');
const git = require('./git');
const rules = require('./rules');
const shell = require('./shell');
const { signature } = require('./failures');

const file = (root, sid) => rt.sidecar(root, sid, 'red');

const TESTING = /test|spec|jest|mocha|\bcheck\b|potato\.js['"]?\s+doctor/i;
// These change files and can change them back, so the tree afterwards says nothing about the tree the tests saw.
const SWAPS = /\bgit\b[^;&|\n]*\s(?:apply|checkout|switch|restore|reset|stash|revert|cherry-pick|am|merge|pull|rebase)\b|\bpatch\s/;
// Linters and `potato doctor` mark their own failures the way test runners do: "✖ 3 problems", "✗ lint   eslint".
const NOT_A_TEST = /^test (?:\d+ problems?\b|(?:lint|types)\s{2})/;

// After a shell command, whether it failed or not: a failing suite piped into tail exits 0.
function note(root, sid, state, cfg, input) {
  const resp = input.tool_response || {};
  const output = typeof input.error === 'string' ? input.error : `${resp.stdout || ''}\n${resp.stderr || ''}`;
  const cmd = String((input.tool_input || {}).command || '');
  const opts = { powershell: input.tool_name === 'PowerShell' };
  if (!state || !state.baseline || !TESTING.test(cmd) || SWAPS.test(cmd) || shell.readOnly(cmd, opts)) return;
  // `potato doctor` indents what a check printed.
  if (!signature(output.replace(/^ {4}(?=\S)/gm, '')).some((s) => s.startsWith('test ') && !NOT_A_TEST.test(s))) return;
  if (shell.writes(cmd, input.cwd || root, root, opts).some((p) => rules.isCode(p))) return;
  // A new file that is neither code nor check config is what a test run leaves behind (coverage, a report).
  const matters = (c) => !rules.matchAny(c.path, cfg.gate.nonCode) && (c.code !== 'A' || rules.isCode(c.path) || rules.matchAny(c.path, cfg.guard.protected));
  if (!git.sessionChanges(root, state, rt.readTouched(root, sid)).some(matters)) rt.writePrivate(file(root, sid), '1\n');
}

const seen = (root, sid) => fs.existsSync(file(root, sid));

// Test checks the run at session start found red, and that no gate has seen pass since.
const known = (baseline, state) =>
  Object.entries((baseline && baseline.checks) || {})
    .filter(([name, c]) => !c.ok && !c.tainted && !c.norun && !(state.passed || []).includes(name))
    .map(([name]) => name);

// Whether these check runs turned a test green that was red before the work.
function fixed(root, sid, state, baseline, ran) {
  const tests = ran.filter((r) => r.kind === 'test');
  const before = known(baseline, state);
  return tests.some((r) => r.ok && before.includes(r.name)) || (seen(root, sid) && tests.length > 0 && tests.every((r) => r.ok));
}

// A green gate over code: what was red before it is no evidence for what comes after it.
function spend(root, sid, state, ran) {
  fs.rmSync(file(root, sid), { force: true });
  const names = ran.filter((r) => r.ok && r.kind === 'test').map((r) => r.name.replace(/ \(scoped\)$/, ''));
  if (names.length) state.passed = [...new Set([...(state.passed || []), ...names])];
}

module.exports = { note, seen, known, fixed, spend };
