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

// Existing test files edited in place in which a line that asserts or states an expected value was removed
// or rewritten, as git's diff shows it: at any size, an emptied file included. The paths go to git in
// batches that each fit on a Windows command line (32,767 characters), and the names in the diff headers
// are decoded, so a name git quotes or ends with a tab is still the file's own.
const ARGV_BUDGET = 24000;
function changedExpectations(root, base, files) {
  if (!base || !files.length) return [];
  const want = new Set(files);
  const out = new Set();
  for (let i = 0; i < files.length; ) {
    const batch = [];
    for (let size = 0; i < files.length && (!batch.length || size + files[i].length < ARGV_BUDGET); i++) {
      batch.push(files[i]);
      size += files[i].length + 1;
    }
    let file = '';
    const args = ['--literal-pathspecs', 'diff', '-U0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '--no-renames', '--relative', base, '--', ...batch];
    for (const row of git.git(root, args).out.split('\n')) {
      if (row.startsWith('+++ ')) file = rules.unquote(row.slice(4)).replace(/^b\//, '');
      else if (row.startsWith('-') && !row.startsWith('---') && want.has(file) && EXPECTED.test(row)) out.add(file);
    }
  }
  return [...out];
}

// Moved test files (git mv or plain mv) in which a line that asserts or states an expected value was
// removed or rewritten: an old such line with no identical line in the new file, as an edit in place would
// show it. Counted, so removing one of two identical lines counts; only trailing whitespace is ignored.
// The two texts are compared directly, as a plainly moved file has no diff against base. The base texts
// come from one git call with the paths on stdin, so moving a directory of tests costs one call.
function movedExpectations(root, base, pairs) {
  if (!base) return [];
  // Unreadable now (binary, over the size limit): no claim either way, and nothing to fetch.
  const readable = pairs.map((m) => ({ rel: m.path, from: m.from, after: rules.readText(root, m.path) })).filter((m) => m.after);
  const before = git.showAll(root, base, readable.map((m) => m.from));
  const out = [];
  for (const { rel, from, after } of readable) {
    if (!before.has(from)) continue;
    const left = new Map();
    for (const line of after.split('\n').map((l) => l.trimEnd())) left.set(line, (left.get(line) || 0) + 1);
    for (const line of before.get(from).split('\n').map((l) => l.trimEnd())) {
      if (!EXPECTED.test(line)) continue;
      const n = left.get(line) || 0;
      if (!n) {
        out.push(rel);
        break;
      }
      left.set(line, n - 1);
    }
  }
  return out;
}

// mine: the session's changes ([{ path, code }]); noted: rules.scanFiles(...).noted for DEBUG.
function collect(root, base, mine, noted, cfg) {
  const notes = [];
  const isTest = (p) => rules.matchAny(p, cfg.guard.tests);
  const code = mine.filter((c) => rules.isCode(c.path));

  const edited = changedExpectations(root, base, code.filter((c) => c.code === 'M' && isTest(c.path)).map((c) => c.path)).concat(
    movedExpectations(root, base, code.filter((c) => c.code === 'R' && isTest(c.path) && isTest(c.from)))
  );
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

module.exports = { DEBUG, collect };
