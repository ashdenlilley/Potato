'use strict';
// potato set up in a subdirectory of a repository (pkg/.potato, with git's top one level up), as in a
// monorepo package. Every path potato handles is relative to pkg/; git prints most paths from the top.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, project, write, hook, cli, start, sh, PASS } = require('./helpers');

const RULES = { rules: [{ id: 'no-var', pattern: '\\bvar\\s', message: 'Use const or let.' }, { id: 'no-eval', pattern: '\\beval\\(', message: 'No eval.' }] };
const commit = (dir, msg) => sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', msg]);
const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop' });
const edit = (p, rel) => hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.dir, rel), old_string: 'x', new_string: 'xy' } });

// A repository with potato under pkg/ and one file outside it; p.dir is pkg/, top is the repository.
function pkg(files, cfg) {
  const inside = { 'src/a.js': 'const a = 1;\n', '.potato/rules.json': JSON.stringify(RULES), '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }], ...(cfg || {}) }), ...(files || {}) };
  const top = project({ 'other/b.js': 'module.exports = 1;\n', ...Object.fromEntries(Object.entries(inside).map(([k, v]) => [`pkg/${k}`, v])) });
  return { ...top, top: top.dir, dir: path.join(top.dir, 'pkg') };
}

test('subdir: the Stop gate applies the rules to what changed under the root, edited or committed', () => {
  // Nothing goes through the per-edit hook here, so the gate finds the change from git alone.
  const p = pkg();
  start(p);
  write(p.dir, { 'src/a.js': 'const a = 1;\nvar b = 2;\n' });
  assert.match(stop(p).json.reason, /✗ potato rules\nsrc\/a\.js:2 {2}\[no-var\]/);

  const c = pkg();
  start(c);
  write(c.dir, { 'src/a.js': 'const a = 1;\nvar b = 2;\n' });
  commit(c.top, 'var');
  assert.match(stop(c).json.reason, /✗ potato rules\nsrc\/a\.js:2 {2}\[no-var\]/, 'a commit made during the session is still the session\'s');
});

test('subdir: potato check and the CI runner fail on a rule hit', () => {
  const p = pkg();
  fs.copyFileSync(path.join(ROOT, 'hooks/lib/rules.js'), path.join(p.dir, '.potato/check.js'));
  sh(p.top, 'git', ['add', '-A']);
  commit(p.top, 'runner');
  const base = sh(p.top, 'git', ['rev-parse', 'HEAD']).trim();
  write(p.dir, { 'src/a.js': 'const a = 1;\nvar b = 2;\n' });

  const check = cli(p, ['check']);
  assert.equal(check.code, 1, check.out + check.err);
  assert.match(check.out + check.err, /src\/a\.js:2 {2}\[no-var\]/);

  commit(p.top, 'var');
  const ci = spawnSync(process.execPath, ['.potato/check.js', '--base', base], { cwd: p.dir, encoding: 'utf8' });
  assert.equal(ci.status, 1, ci.stdout + ci.stderr);
  assert.match(ci.stderr, /src\/a\.js:2 {2}\[no-var\][\s\S]*1 violation\(s\) in this change/);
});

test('subdir: strict mode still guards potato\'s own settings', () => {
  const p = pkg({}, { mode: 'strict' });
  start(p);
  write(p.dir, { '.potato/config.json': JSON.stringify({ mode: 'off' }) });
  assert.match(stop(p).json.reason, /✗ weakened checks\ncheck config changed: \.potato\/config\.json/);

  // A rule taken out: the gate compares the file with the base version, which it must be able to read.
  const r = pkg({}, { mode: 'strict' });
  start(r);
  write(r.dir, { '.potato/rules.json': JSON.stringify({ rules: RULES.rules.slice(0, 1) }) });
  assert.match(stop(r).json.reason, /✗ weakened checks\ncheck config changed: \.potato\/rules\.json/);
});

test('subdir: a change outside the root still makes the gate run again, since checks can read it', () => {
  const RUN = 'node -e "const f = \'../shared/new.js\'; process.exit(require(\'fs\').existsSync(f) && /bad/.test(require(\'fs\').readFileSync(f, \'utf8\')) ? 1 : 0)"';
  const p = pkg({}, { checks: [{ name: 'unit', kind: 'test', run: RUN }] });
  start(p);
  write(p.dir, { 'src/a.js': 'const a = 2;\n' });
  assert.match(stop(p).json.systemMessage, /✓ unit/);
  write(p.top, { 'shared/new.js': 'bad\n' });
  assert.match(stop(p).json.reason, /✗ unit/, 'a new file outside the root: the green run is not reused');
  write(p.top, { 'shared/new.js': 'all good now\n' });
  assert.match(stop(p).json.systemMessage, /✓ unit/);
  write(p.top, { 'shared/new.js': 'bad again\n' });
  assert.match(stop(p).json.reason, /✗ unit/, 'the same untracked file with new content: not reused either');
});

test('subdir: an edit to a tracked file outside the root makes the gate run again, whatever diff.relative says', () => {
  // The check reads a file the repository tracks, outside pkg/. The setting is the repository's own here,
  // so the test holds whatever the suite-wide settings in helpers.js are.
  const RUN = 'node -e "process.exit(/bad/.test(require(\'fs\').readFileSync(\'../shared/x.js\', \'utf8\')) ? 1 : 0)"';
  const p = pkg({}, { checks: [{ name: 'unit', kind: 'test', run: RUN }] });
  sh(p.top, 'git', ['config', 'diff.relative', 'true']);
  write(p.top, { 'shared/x.js': 'ok\n' });
  sh(p.top, 'git', ['add', '-A']);
  commit(p.top, 'shared');
  start(p);
  write(p.dir, { 'src/a.js': 'const a = 2;\n' });
  write(p.top, { 'shared/x.js': 'fine\n' });
  assert.match(stop(p).json.systemMessage, /✓ unit/);
  write(p.top, { 'shared/x.js': 'bad\n' });
  assert.match(stop(p).json.reason, /✗ unit/, 'the same tracked file, changed again: the green run is not reused');
});

test('subdir: a test moved out from under the root, staged or committed, is a deleted test there', () => {
  for (const committed of [false, true]) {
    const p = pkg({ 'tests/a.test.js': 'assert.equal(a(), 1);\n' }, { mode: 'strict' });
    start(p);
    fs.mkdirSync(path.join(p.top, 'shared'), { recursive: true });
    sh(p.top, 'git', ['mv', 'pkg/tests/a.test.js', 'shared/a.test.js']);
    if (committed) commit(p.top, 'move');
    assert.match(stop(p).json.reason, /✗ weakened checks\ntests deleted: tests\/a\.test\.js/, committed ? 'committed' : 'staged');
  }
});

test('subdir: what the base already had is not new, and the human is told what was written', () => {
  const p = pkg({
    'package.json': JSON.stringify({ name: 'x', dependencies: { leftpad: '1.0.0' } }),
    'src/b.js': '// eslint-disable-next-line no-console\nconsole.log(1);\n',
    'tests/b.test.js': 'assert.equal(b(), 1);\n',
  });
  start(p);
  write(p.dir, { 'package.json': JSON.stringify({ name: 'x', dependencies: { leftpad: '1.0.1' } }) });
  write(p.dir, { 'src/b.js': '// eslint-disable-next-line no-console\nconsole.log(1);\nconst c = 3;\n' });
  write(p.dir, { 'tests/b.test.js': 'assert.equal(b(), 2);\n' });
  // A rule added (allowed in gate mode) is potato's own file, not source the agent wrote.
  write(p.dir, { '.potato/rules.json': JSON.stringify({ rules: [...RULES.rules, { id: 'no-debugger', pattern: 'debugger;', message: 'No debugger.' }] }) });
  const r = stop(p);
  const said = JSON.stringify(r.json);
  assert.doesNotMatch(said, /new dependencies/);
  assert.doesNotMatch(said, /no-new-suppression/);
  assert.match(r.json.systemMessage, /unit/, 'the gate ran and passed');
  // What the human reads about the change: its size (package.json counts as source, as at the top),
  // and an expectation rewritten in an existing test.
  assert.match(r.json.systemMessage, /\+2 source, \+1 test lines in 3 files/);
  assert.match(r.json.systemMessage, /assertions changed or removed in existing tests: tests\/b\.test\.js/);

  const size = cli(p, ['size']);
  assert.match(size.out, /^\+2 source lines, \+1 test lines, in 3 file\(s\)/);
  assert.doesNotMatch(size.out, /New dependencies/);
});

test('subdir: a git mv inside the root keeps old lines old and new lines new, in sense and the gate', () => {
  const p = pkg({ 'src/old.js': 'var legacy = 1;\nmodule.exports = legacy;\n' });
  start(p);
  fs.mkdirSync(path.join(p.dir, 'lib'), { recursive: true });
  sh(p.dir, 'git', ['mv', 'src/old.js', 'lib/old.js']);
  write(p.dir, { 'lib/old.js': 'var legacy = 1;\nmodule.exports = legacy;\nconst added = 2;\n' });
  assert.equal(edit(p, 'lib/old.js').json, null, 'the moved line is not the agent\'s');

  write(p.dir, { 'lib/old.js': 'var legacy = 1;\nmodule.exports = legacy;\nvar fresh = 3;\n' });
  const sensed = edit(p, 'lib/old.js');
  assert.match(sensed.json.reason, /lib\/old\.js:3 {2}\[no-var\]/);
  assert.doesNotMatch(sensed.json.reason, /lib\/old\.js:1 /);
  const gate = stop(p).json.reason;
  assert.match(gate, /lib\/old\.js:3 {2}\[no-var\]/);
  assert.doesNotMatch(gate, /lib\/old\.js:1 /);
});

test('subdir: the loop will not start on work staged outside the root, which its commits would take', () => {
  const p = pkg();
  write(p.top, { 'other/b.js': 'module.exports = 2;\n' });
  sh(p.top, 'git', ['add', 'other/b.js']);
  const r = hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: '/potato loop-fragile' });
  assert.match(r.json.reason, /potato loop not started: commit or stash your changes first[\s\S]*other\/b\.js/);
  assert.equal(sh(p.top, 'git', ['branch', '--show-current']).trim().startsWith('potato/loop-'), false);
});
