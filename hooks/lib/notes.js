'use strict';
// Things the human should glance at, found in the session's own diff. Never a failure and never sent to
// the model: each is a pattern that is usually fine and occasionally the whole story.

const path = require('path');
const git = require('./git');
const rules = require('./rules');

const ASSERT = /\bassert|\bexpect\s*\(|\.should\b|\bshould\.|\brequire\.\w+\(|\bt\.(?:Error|Fatal|Fail)\w*\(|pytest\.raises|\.toThrow|#\[should_panic|\bpanic!/;
const EXPECTED = new RegExp(`${ASSERT.source}|\\b(?:want|expected)\\b`);
// [ \t], not \s: under /m, ^\s* would walk every run of blank lines once per line.
const TEST_DEF = /\b(?:it|test)[ \t]*\(|^[ \t]*(?:async[ \t]+)?def test_|^func Test\w*\(|#\[(?:tokio::)?test\]/m;
const LEFTOVER = ['*.orig', '*.rej', '*.bak', '*.tmp', '*~'];

// Rules for rules.scanFiles({ notes }): debugger statements on lines this session added.
const DEBUG = [
  { id: 'debugger', re: /^\s*debugger\b/, paths: ['*.{js,jsx,ts,tsx,mjs,cjs,mts,cts,vue,svelte}'] },
  { id: 'breakpoint', re: /\bbreakpoint\(\)|\bpdb\.set_trace\(\)/, paths: ['*.py'] },
  { id: 'dbg', re: /\bdbg!\(/, paths: ['*.rs'] },
];

function few(list) {
  const shown = list.slice(0, 5).join(', ');
  return list.length > 5 ? `${shown} and ${list.length - 5} more` : shown;
}

// Existing test files in which a line that asserts or states an expected value was removed or rewritten.
function changedExpectations(root, base, files) {
  if (!base || !files.length) return [];
  const out = new Set();
  let file = '';
  for (const row of git.git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '--no-renames', '--relative', base, '--', ...files.slice(0, 200)]).out.split('\n')) {
    if (row.startsWith('+++ ')) file = row.slice(4).replace(/^b\//, '');
    else if (row.startsWith('-') && !row.startsWith('---') && EXPECTED.test(row)) out.add(file);
  }
  return [...out];
}

// mine: the session's changes ([{ path, code }]); noted: rules.scanFiles(...).noted for DEBUG.
function collect(root, base, mine, noted, cfg) {
  const notes = [];
  const isTest = (p) => rules.matchAny(p, cfg.guard.tests);
  const code = mine.filter((c) => rules.isCode(c.path));

  const edited = changedExpectations(root, base, code.filter((c) => c.code === 'M' && isTest(c.path)).map((c) => c.path));
  if (edited.length) notes.push(`assertions changed or removed in existing tests: ${few(edited)}. Worth your eye.`);

  const hollow = code.filter((c) => c.code === 'A' && isTest(c.path)).map((c) => c.path).filter((p) => {
    const text = rules.readText(root, p);
    return TEST_DEF.test(text) && !ASSERT.test(text);
  });
  if (hollow.length) notes.push(`new tests with no assertion: ${few(hollow)}. Worth your eye.`);

  // A source file moved to a name that is not source (a.js -> a.js.bak) is gone as source.
  const gone = mine
    .filter((c) => (c.code === 'D' && rules.isCode(c.path) && !isTest(c.path)) || (c.code === 'R' && rules.isCode(c.from) && !isTest(c.from) && !rules.isCode(c.path)))
    .map((c) => (c.code === 'R' ? c.from : c.path));
  if (gone.length) notes.push(`source files deleted: ${few(gone)}. Worth your eye.`);

  const left = mine.filter((c) => (c.code === 'A' || c.code === 'R') && rules.matchAny(path.posix.basename(c.path), LEFTOVER)).map((c) => c.path);
  const debug = [...new Set((noted || []).map((h) => `${h.file}:${h.line}`))];
  if (left.length || debug.length) notes.push(`left behind: ${few(left.concat(debug.map((d) => `debugger at ${d}`)))}.`);
  return notes;
}

module.exports = { DEBUG, collect, changedExpectations };
