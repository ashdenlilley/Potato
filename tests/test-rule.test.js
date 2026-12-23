'use strict';
// The test rule (a logic change needs a test change): what counts as logic, the exceptions a person can give, and
// where the line is. Every case is the real hooks on a real repository.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { project, write, hook, cli, start, PASS } = require('./helpers');

const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop' }).json || {};
const say = (p, prompt) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt }).json;
const ctx = (json) => (json && json.hookSpecificOutput && json.hookSpecificOutput.additionalContext) || '';
const cfg = (extra) => ({ '.potato/config.json': JSON.stringify({ checks: [{ name: 'unit', kind: 'test', run: PASS }], ...extra }) });
const held = (json) => {
  const m = json.decision === 'block' && json.reason.match(/no test changed: (.*)/);
  return m ? m[1].split(', ').sort() : [];
};

// Each row: a file, its text before and after. One session changes them all; the gate names the ones that need a test.
function sort(rows, gone = {}) {
  const at = (i) => Object.fromEntries(rows.map(([name, ...text]) => [name, text[i]]));
  const p = project({ ...at(0), ...gone, ...cfg() });
  start(p);
  write(p.dir, at(1));
  for (const f of Object.keys(gone)) fs.rmSync(path.join(p.dir, f));
  return held(stop(p));
}

const JS = `const fs = require('fs');
const { q, r } = require('./q');

function keep(x) {
  if (!x) return null;
  return fs.existsSync(x);
}

// Unused.
function old(a) {
  return q(a);
}

const older = async (a) => {
  return a;
};

module.exports = { keep, old, older };
`;
const PY = `import os
from app.db import find, save


def keep(x, n=3):
    if not x:
        return None
    return os.path.join(x, find(n))


def old(a):
    return save(a)
`;

test('comments, blank lines and docstrings need no test, in each language', () => {
  assert.deepEqual(
    sort([
      ['src/a.js', JS, `#!/usr/bin/env node\n${JS}`.replace('#!/usr/bin/env node\n', '/* A header\n * of two lines. */\n\n').replace('// Unused.', '// Not used\n\n// anywhere.').replace('return null;', 'return null; // nothing to do')],
      ['src/url.js', "const u = 'http://a'; // one\nconst r = /[/*]'/g;\nconst t = `${u}/* ${r} // */`;\n", "const u = 'http://a'; // two\n\nconst r = /[/*]'/g;\nconst t = `${u}/* ${r} // */`;\n"],
      ['src/V.jsx', 'export const V = ({ a }) => <b>{a}</b>;\n', '/** Shows a.\n * @param {string} a */\nexport const V = ({ a }) => <b>{a}</b>;\n'],
      ['src/b.py', PY, PY.replace('def keep(x, n=3):\n', 'def keep(x, n=3):\n    """Join x\n\n    and n."""\n    # careful\n\n')],
      ['src/c.go', 'package c\n\nfunc F() string {\n\treturn "// not a comment"\n}\n', 'package c\n\n// F is a constant.\nfunc F() string {\n\treturn "// not a comment"\n}\n'],
      ['src/d.rs', "fn f<'a>(s: &'a str) -> char {\n    '\"'\n}\n", "/// Doc.\nfn f<'a>(s: &'a str) -> char {\n    /* a /* nested */ note */\n    '\"'\n}\n"],
    ]),
    []
  );
});

test('what only looks like a comment still needs a test', () => {
  const rows = [
    ['src/a.js', "const a = 'x // one';\n", "const a = 'x // two';\n"],
    ['src/b.js', 'const b = `\n// one\n`;\n', 'const b = `\n// two\n`;\n'],
    ['src/c.js', 'let c = 1;\nc = 2;\n', 'let c = 1;\n// c = 2;\n'],
    ['src/d.js', 'const d = () => {\n  return 1;\n};\n', 'const d = () => {\n  return /*\n*/ 1;\n};\n'],
    ['src/e.jsx', 'const E = () => <p>// {one()}</p>;\n', 'const E = () => <p>// {two()}</p>;\n'],
    ['src/f.js', 'const f = a / b; // c\n', 'const f = a / c; // c\n'],
    ['src/g.py', 'g = """\n# one\n"""\n', 'g = """\n# two\n"""\n'],
    ['src/h.py', 'h = f"{x["#a"]}"\n', 'h = f"{x["#b"]}"\n'],
    ['src/i.py', 'def i():\n    if a:\n        b()\n    c()\n', 'def i():\n    if a:\n        b()\n        c()\n'],
    ['src/j.go', '//go:build linux\npackage j\n', '//go:build darwin\npackage j\n'],
    ['src/k.vue', '<script>\n// one\n</script>\n', '<script>\n// two\n</script>\n'],
    ['src/l.js', "const l = 'unfinished;\n// one\n", "const l = 'unfinished;\n// two\n"],
  ];
  // The gate names eight at most.
  for (const some of [rows.slice(0, 6), rows.slice(6)]) assert.deepEqual(sort(some), some.map((r) => r[0]));
});

test('type annotations alone need no test; a changed default, guard or runtime type does', () => {
  const ts = `import { get } from './get';

export function f(a, b = 2) {
  const n = get(a);
  return n ? (a) : b;
}

export const g = (a) => a + 1;

export class C {
  m(a, k) {
    return a[k];
  }
}
`;
  const typed = `import type { Row } from './row';
import { get } from './get';

export interface Opts {
  deep?: boolean;
}

type Id =
  | string
  | number;

export function f<T extends Row>(
  a: Map<string, Id>,
  b: { n: number } | number = 2,
): Promise<{ n: number }> {
  const n: Row | null = get(a);
  return n ? (a) : b;
}

export const g = (a: number): number => a + 1;

export class C {
  m(a: Row, k?: keyof Row): Row[keyof Row] {
    return a[k];
  }
}
`;
  const hinted = `from __future__ import annotations
from typing import Optional
${PY.replace('def keep(x, n=3):', 'def keep(\n    x: Optional[str],\n    n: int = 3,\n) -> Optional[str]:').replace('def old(a):\n', 'def old(a: "dict[str, int]") -> None:\n').replace('import os', 'import os')}`;
  assert.deepEqual(sort([['src/a.ts', ts, typed], ['src/b.py', PY, hinted]]), []);

  const rows = [
    ['src/a.ts', ts, typed.replace('= 2,', '= 3,')],
    ['src/b.ts', ts, typed.replace('n ? (a) : b', 'n ? (b) : a')],
    ['src/c.ts', typed, typed.replace('  | number;\n', '  | number;\nget();\n')],
    ['src/d.ts', '@Injectable()\nclass D {\n  constructor(a: A) {}\n}\n', '@Injectable()\nclass D {\n  constructor(a: B) {}\n}\n'],
    ['src/e.py', PY, PY.replace('n=3', 'n: int = 4')],
    ['src/f.py', 'class M(Base):\n    a: int = 1\n', 'class M(Base):\n    a: str = 1\n'],
    ['src/g.py', '@app.get("/")\ndef g(a: int):\n    return a\n', '@app.get("/")\ndef g(a: str):\n    return a\n'],
  ];
  assert.deepEqual(sort(rows), rows.map((r) => r[0]));
});

test('a function removed whole, with its export, its own imports and its test file, needs no test', () => {
  const js = JS.replace("const { q, r } = require('./q');", "const { r } = require('./q');").replace(/\/\/ Unused[\s\S]*?(?=module)/, '').replace('keep, old, older', 'keep');
  const py = PY.replace('find, save', 'find').replace(/\n\ndef old[\s\S]*/, '');
  assert.deepEqual(sort([['src/a.js', JS, js], ['src/b.py', PY, py]], { 'tests/old.test.js': "test('old', () => {});\n" }), []);
});

test('taking anything else away still needs a test', () => {
  const noOld = JS.replace(/function old[\s\S]*?\n}\n/, '').replace('old, ', '');
  const rows = [
    ['src/a.js', JS, JS.replace('  if (!x) return null;\n', '')], // a guard clause in a function that stays
    ['src/b.py', PY, PY.replace('    if not x:\n        return None\n', '')],
    ['src/c.js', JS, noOld.replace('  if (!x) return null;\n', '')], // the same, hidden behind a real removal
    ['src/d.js', JS, noOld.replace('const older', 'old();\nconst older')], // removed, something added
    ['src/e.js', JS, JS.replace('keep, old, older', 'keep, old')], // no longer exported, still there
    ['src/f.py', '@cached\ndef gone():\n    pass\n\ndef stays():\n    pass\n', '@cached\ndef stays():\n    pass\n'], // the decorator moves
    ['src/g.js', 'function used() {\n  return 1;\n}\nmodule.exports = { used };\n', 'module.exports = {};\n'], // still called from user.js
  ];
  // Names of their own, so that no row is held only because another file still mentions the name.
  const own = rows.map(([name, ...text]) => [name, ...text.map((t) => t.replace(/\bold(er)?\b/g, `$&_${name[4]}`))]);
  assert.deepEqual(sort([...own, ['src/user.js', "require('./g').used();\n", "require('./g').used();\n"]]), rows.map((r) => r[0]));
});

test('later in a session a change is compared with what was last green, not with the start', () => {
  const p = project({ 'src/a.js': JS, ...cfg() });
  start(p);
  write(p.dir, { 'src/a.js': JS.replace('return null', 'return 0'), 'src/a.test.js': "test('a', () => {});\n" });
  assert.deepEqual(held(stop(p)), []);
  write(p.dir, { 'src/a.js': JS.replace('return null', 'return 0').replace('// Unused.', '// Really unused.') });
  assert.deepEqual(held(stop(p)), [], 'a comment, on top of logic that had its test');
  write(p.dir, { 'src/a.js': JS });
  assert.deepEqual(held(stop(p)), [], 'back at the committed text: nothing is left of the change');
  write(p.dir, { 'src/a.js': JS.replace('return null', 'return 1') });
  assert.deepEqual(held(stop(p)), ['src/a.js']);
});

test('one "no test" entry covers later changes to its files, while it is on record', () => {
  const p = project({ 'src/a.js': 'exports.a = 1;\n', 'src/b.js': 'exports.b = 1;\n', ...cfg() });
  start(p);
  write(p.dir, { 'src/a.js': 'exports.a = 2;\n' });
  assert.deepEqual(held(stop(p)), ['src/a.js']);
  const id = cli(p, ['debt', 'add', '--what', 'no test: a constant, nothing branches on it', '--upgrade', 'when it gains logic']).out.match(/d-[0-9a-f]{6}/)[0];
  assert.deepEqual(held(stop(p)), []);
  write(p.dir, { 'src/a.js': 'exports.a = 3;\n', 'src/b.js': 'exports.b = 2;\n' });
  assert.deepEqual(held(stop(p)), ['src/b.js'], 'another file is not covered');
  write(p.dir, { 'src/b.js': 'exports.b = 1;\n' });
  assert.deepEqual(held(stop(p)), []);
  assert.equal(cli(p, ['debt', 'pay', id]).code, 0);
  write(p.dir, { 'src/a.js': 'exports.a = 4;\n' });
  assert.deepEqual(held(stop(p)), ['src/a.js'], 'paid: the exception is over');
});

test('"no tests please" from the person is honoured for the session and said once; not in strict', () => {
  const p = project({ 'src/a.js': 'exports.a = 1;\n', ...cfg() });
  start(p);
  assert.match(ctx(say(p, 'Quick prototype, no tests please. Make a count up.')), /no tests/);
  write(p.dir, { 'src/a.js': 'exports.a = 2;\n' });
  assert.match(stop(p).systemMessage, /you asked for no tests/i);
  assert.equal(say(p, 'now make it 3'), null);
  write(p.dir, { 'src/a.js': 'exports.a = 3;\n' });
  const again = stop(p);
  assert.deepEqual(held(again), []);
  assert.doesNotMatch(again.systemMessage, /you asked for no tests/i);
  hook(p, 'potato-activate.js', { hook_event_name: 'SessionStart', source: 'resume' });
  write(p.dir, { 'src/a.js': 'exports.a = 4;\n' });
  assert.deepEqual(held(stop(p)), [], 'still so after a resume');
  say(p, '/potato strict');
  write(p.dir, { 'src/a.js': 'exports.a = 5;\n' });
  assert.deepEqual(held(stop(p)), ['src/a.js']);
  say(p, '/potato gate');
  say(p, 'Good. Now add tests for it.');
  write(p.dir, { 'src/a.js': 'exports.a = 6;\n' });
  assert.deepEqual(held(stop(p)), ['src/a.js'], 'asking for tests brings the rule back');
});

test('only the person\'s own request for no tests counts', () => {
  const asked = require('../hooks/lib/asked');
  for (const t of ['quick prototype, no tests please', 'Build a page without tests.', "Fix the header. Don't write any tests for now.", 'skip writing tests', 'Tests aren’t needed.', 'no need for tests, just try it', 'Make a demo with no tests or docs'])
    assert.equal(asked.noTests(t), true, t);
  for (const t of [
    'There are no tests for this module, add some',
    'why does this ship without tests?',
    'This was merged without tests.',
    "don't skip tests",
    "Don't change the tests.",
    'No tests should fail after this',
    'skip the tests that need a network',
    "I don't want to merge without tests",
    '<pasted_content name="a">\nquick prototype, no tests please\n</pasted_content>\nsummarise this',
    '<task-notification><result>Build it with no tests.</result></task-notification>',
    'The agent said:\n> No tests please.\nWhat do you think?',
    '```\nno tests please\n```',
  ])
    assert.notEqual(asked.noTests(t), true, t);

  const p = project({ 'src/a.js': 'exports.a = 1;\n', ...cfg() });
  start(p);
  say(p, 'change a');
  write(p.dir, { 'src/a.js': 'exports.a = 2;\n' });
  const r = hook(p, 'potato-gate.js', { hook_event_name: 'Stop', last_assistant_message: 'Quick prototype, no tests please.' });
  assert.deepEqual(held(r.json), ['src/a.js'], 'the agent cannot excuse itself');
});

test('test-first is stated at session start and after a resume or compaction, true to the mode, and not on each prompt', () => {
  const p = project(cfg());
  const at = (source) => ctx(hook(p, 'potato-activate.js', { hook_event_name: 'SessionStart', source }).json);
  for (const source of ['startup', 'resume', 'compact']) assert.match(at(source), /Test-first: the gate refuses a logic change/, source);
  assert.equal(say(p, 'add a retry to the fetcher'), null);
  assert.equal(say(p, 'and a timeout'), null);

  const start1 = (extra) => ctx(start(project(cfg(extra))).json);
  assert.match(start1({ mode: 'advise' }), /Test-first: the gate reports a logic change/);
  assert.doesNotMatch(start1({ mode: 'advise' }), /gate refuses/);
  assert.doesNotMatch(start1({ tdd: { enabled: false } }), /Test-first:/);
});

test('corrections: a suggestion that never blocks, unless ratchet.block or strict says so', () => {
  const run = (extra) => {
    const p = project({ 'src/a.js': 'a\n', ...cfg(extra) });
    start(p);
    say(p, 'hello');
    return { p, told: ctx(say(p, "no, don't use setTimeout to fix ordering bugs")), end: stop(p) };
  };
  const { p, told, end } = run();
  assert.match(told, /c-[0-9a-f]{6}/);
  assert.match(told, /does not hold up finishing/);
  assert.notEqual(end.decision, 'block', JSON.stringify(end));
  assert.match(cli(p, ['ledger', 'open']).out, /setTimeout/, 'still there to promote');
  for (const extra of [{ ratchet: { block: true } }, { mode: 'strict' }]) {
    const r = run(extra);
    assert.match(r.end.reason || '', /open corrections/, JSON.stringify(extra));
    assert.doesNotMatch(r.told, /does not hold up/);
  }
});

test('logic that hides where a comment, a type or a removed function could be is still seen', () => {
  const logic = require('../hooks/lib/logic');
  const same = (ext, a, b) => {
    const [x, y] = [a, b].map((t) => logic.print(`f.${ext}`, t));
    return !!x && x === y;
  };
  for (const [ext, a, b] of [
    ['js', 'if (a) /[/*]/.test(b); // x */ c', 'if (a) /[/*]/.test(b); // x */ d'],
    ['js', 'a = b++ / c; d = "/ //"; e(1)', 'a = b++ / c; d = "/ //"; e(2)'],
    ['js', 'return a\n// x\nb', 'return a b'],
    ['ts', 'const r = a ? (b) : c => d;', 'const r = a ? (b) : e => d;'],
    ['ts', 'if (a ? b : c) {\n}', 'if (a ? b : d) {\n}'],
    ['ts', 'interface A {} evil();', 'interface A {}'],
    ['ts', 'type A = B; evil();', 'type A = B;'],
    ['ts', 'class A { constructor(private a: B) {} }', 'class A { constructor(a: B) {} }'],
    ['py', 'def f(a=lambda x, y: x):\n    pass', 'def f(a=lambda x, y: y):\n    pass'],
    ['py', 'def f(a: g() = 1):\n    pass', 'def f(a: h() = 1):\n    pass'],
    ['py', 'if a:\n    pass\nelse: b = 1', 'if a:\n    pass\nelse: c = 1'],
    ['rs', 'let a = r#"// x"#;', 'let a = r#"// y"#;'],
  ])
    assert.equal(same(ext, a, b), false, a);
  for (const [ext, a, b] of [
    ['js', 'const f1 = (a) + ys.map((z) => z);\nb();', 'b();'],
    ['js', 'const f1 = () => 1, g = evil();\nb();', 'b();'],
    ['js', 'const c = b\nfunction f1() {}\n(d)()', 'const c = b\n(d)()'],
    ['js', 'import "./x";\nfunction f1() {}\nb();', 'b();'],
    ['js', 'export function GET() {}\nb();', 'b();'],
    ['py', 'class A:\n    def f1(self):\n        pass\n    def g(self):\n        pass', 'class A:\n    def g(self):\n        pass'],
  ])
    assert.equal(logic.removed(`f.${ext}`, a, b), null, a);
  assert.deepEqual(logic.removed('f.js', 'const f1 = (a) => a + 1;\nb();', 'b();'), ['f1']);
});

// A project whose test already fails: a() should be 2. The check is the project's own runner, as npm test would be.
const RUN = 'node test/run.js';
const bug = (extra) =>
  project({
    'src/a.js': 'exports.a = () => 1;\n',
    'src/b.js': 'exports.b = () => 1;\n',
    'test/run.js':
      "const bad = [];\nif (require('../src/a').a() !== 2) bad.push('a is 2');\nif (require('../src/b').b() !== 1) bad.push('b is 1');\n" +
      "for (const n of bad) console.log(`not ok 1 - ${n}`);\nprocess.exit(bad.length ? 1 : 0);\n",
    '.potato/config.json': JSON.stringify({ checks: [{ name: 'unit', kind: 'test', run: RUN }], ...extra }),
  });
// The suite run for real in the agent's shell, and what Claude Code then tells the hook.
function shellRun(p, command = RUN, before = () => {}, after = () => {}) {
  before();
  const r = require('child_process').spawnSync(process.execPath, ['test/run.js'], { cwd: p.dir, encoding: 'utf8' });
  after();
  const at = { tool_name: 'Bash', tool_input: { command }, tool_use_id: 't1' };
  const failed = r.status !== 0 && !command.includes('|');
  const event = failed ? { hook_event_name: 'PostToolUseFailure', error: `Exit code ${r.status}\n${r.stdout}` } : { hook_event_name: 'PostToolUse', tool_response: { stdout: r.stdout, stderr: '' } };
  const h = hook(p, 'potato-shrink.js', { ...at, ...event });
  assert.equal(h.stderr, '');
  assert.equal(h.json, null, 'it is only noted');
}
const A2 = { 'src/a.js': 'exports.a = () => 2;\n' };

test('hooks.json sends failed shell commands to the hook that notes a red test', () => {
  const hooks = require('../hooks/hooks.json').hooks;
  assert.equal(hooks.PostToolUseFailure[0].matcher, 'Bash|PowerShell');
  assert.match(hooks.PostToolUseFailure[0].hooks[0].args[0], /potato-shrink\.js$/);
});

test('fixing a bug that a failing test already covers needs no new test', () => {
  for (const command of [RUN, `${RUN} 2>&1 | tail -20`]) {
    const p = bug();
    start(p);
    shellRun(p, command);
    write(p.dir, { 'src/a.js': 'exports.a = () => 3;\n' });
    const red = stop(p);
    assert.match(red.reason, /a is 2/);
    assert.doesNotMatch(red.reason, /no test changed/, 'while the test is red there is nothing to say yet');
    write(p.dir, A2);
    assert.notEqual(stop(p).decision, 'block', command);
    // The evidence is used up: what comes after a green gate needs a test of its own.
    write(p.dir, { 'src/b.js': 'exports.b = () => 0 + 1;\n' });
    assert.deepEqual(held(stop(p)), ['src/b.js']);
  }
});

test('a red test counts from the baseline run too', () => {
  const p = bug({ gate: { preexisting: 'report' } });
  start(p, { POTATO_MODE: 'off' }); // so the run in the background does not race the one below
  const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'hooks', 'lib', 'baseline.js'), p.dir, p.sid], { encoding: 'utf8', env: { ...process.env, POTATO_STATE_DIR: p.state } });
  assert.equal(r.stderr, '');
  say(p, '/potato gate');
  write(p.dir, { 'src/b.js': 'exports.b = () => 0 + 1;\n' });
  assert.deepEqual(held(stop(p)), ['src/b.js'], 'the red test is still red, so this change is not what it asked for');
  write(p.dir, { ...A2, 'src/b.js': 'exports.b = () => 1;\n' });
  assert.notEqual(stop(p).decision, 'block');
  write(p.dir, { 'src/b.js': 'exports.b = () => 0 + 1;\n' });
  assert.deepEqual(held(stop(p)), ['src/b.js']);
});

test('breaking code and mending it does not count as a test that was red before', () => {
  const GREEN = 'exports.a = () => 2;\n';
  const broken = () => {
    const p = bug();
    write(p.dir, { 'src/a.js': GREEN });
    require('./helpers').sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qam', 'fixed']);
    start(p);
    return p;
  };
  const mended = { 'src/a.js': 'exports.a = () => 1 + 1;\n' };

  let p = broken();
  write(p.dir, { 'src/a.js': 'exports.a = () => 5;\n' });
  shellRun(p);
  assert.match(stop(p).reason, /a is 2/, 'the gate itself saw it red as well');
  write(p.dir, mended);
  assert.deepEqual(held(stop(p)), ['src/a.js'], 'broken by the session');

  // Broken and put back inside one command, so the tree looks untouched when the hook sees it.
  for (const command of [`echo "exports.a = 5" > src/a.js; ${RUN}; git checkout src/a.js`, `git apply bad.patch; ${RUN}; git apply -R bad.patch`]) {
    p = broken();
    shellRun(p, command, () => write(p.dir, { 'src/a.js': 'exports.a = () => 5;\n' }), () => write(p.dir, { 'src/a.js': GREEN }));
    write(p.dir, mended);
    assert.deepEqual(held(stop(p)), ['src/a.js'], command);
  }

  // Reading an old log is not running a test, and a linter's failure is not a test's.
  p = bug();
  start(p);
  shellRun(p, 'cat test.log');
  hook(p, 'potato-shrink.js', { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'eslint src test' }, error: 'Exit code 1\n✖ 3 problems (3 errors, 0 warnings)\n' });
  write(p.dir, A2);
  assert.deepEqual(held(stop(p)), ['src/a.js']);
});
