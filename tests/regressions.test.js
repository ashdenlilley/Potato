'use strict';
// Each test pins a defect found by independent review of the first version.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const detect = require('../hooks/lib/detect');
const rt = require('../hooks/lib/runtime');
const summary = require('../hooks/lib/summary');
const { project, write, hook, cli, start, config, sh, PASS, FAIL } = require('./helpers');

const pre = (p, tool_name, tool_input) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name, tool_input });
const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop' });
const say = (p, prompt) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt });
const decision = (r) => r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.permissionDecision;
const commit = (p, msg, extra) => sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', msg, ...(extra || [])]);
const RULE = ['--message', 'Await the event instead of guessing with a timer.'];

test('a brace glob in --paths is one glob, and the gate survives a malformed one in config', () => {
  const p = project({ 'src/a.ts': 'ok\n' });
  const add = cli(p, ['rule', 'add', '--id', 'no-timer', '--pattern', 'setTimeout\\(', '--paths', 'src/**/*.{ts,tsx},lib/**', ...RULE]);
  assert.equal(add.code, 0, add.err);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(p.dir, '.potato/rules.json'), 'utf8')).rules[0].paths, ['src/**/*.{ts,tsx}', 'lib/**']);
  assert.match(cli(p, ['rule', 'add', '--id', 'x', '--pattern', 'y', '--paths', 'src/*.{ts', ...RULE]).err, /unbalanced braces/);
  config(p, { guard: { exclude: ['src/{broken'] }, checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  start(p);
  write(p.dir, { 'src/a.ts': 'setTimeout(x, 1);\n' });
  assert.equal(stop(p).json.decision, 'block', 'a bad glob must not switch the gate off');
});

test('a configured check with no name still blocks when it fails', () => {
  const p = project();
  config(p, { checks: [{ kind: 'test', run: FAIL }] });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  assert.equal(stop(p).json.decision, 'block');
});

test('a hook that crashes tells the human instead of failing silently', () => {
  const p = project();
  fs.mkdirSync(path.join(p.dir, '.potato'), { recursive: true });
  fs.mkdirSync(path.join(p.dir, '.potato', 'config.json'));
  const r = hook(p, 'potato-gate.js', { hook_event_name: 'Stop' });
  assert.equal(r.code, 0);
  if (r.json) assert.match(r.json.systemMessage || '', /crashed|potato/);
});

test('before the first commit, editing a staged file still triggers the gate', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'potato-nohead-')));
  const p = { dir, state: fs.mkdtempSync(path.join(os.tmpdir(), 'potato-state-')), sid: 's1' };
  write(dir, { 'a.js': '1\n' });
  sh(dir, 'git', ['init', '-q']);
  sh(dir, 'git', ['add', '-A']);
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  sh(dir, 'git', ['add', '-A']);
  start(p);
  assert.equal(stop(p).json, null);
  write(dir, { 'a.js': '1234567\n' });
  assert.equal(stop(p).json.decision, 'block');
});

test('after a release, a new correction on the same tree is still enforced', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }], gate: { maxAttempts: 1 } });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  stop(p);
  assert.match(stop(p).json.systemMessage, /still RED/);
  assert.equal(stop(p).json, null);
  say(p, 'ok');
  say(p, "no, don't use var anywhere in this codebase");
  const r = stop(p);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /open corrections/);
});

test('the CI runner fails loudly when the base cannot be resolved', () => {
  const p = project();
  cli(p, ['init']);
  const r = spawnSync(process.execPath, ['.potato/check.js', '--base', 'origin/does-not-exist'], { cwd: p.dir, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot find a merge base/);
});

test('gate: touching or moving a line that already carried a marker is not a new suppression', () => {
  const p = project({ 'src/a.js': 'run(); // eslint-disable-line no-console\n', 'tests/old.test.ts': '// @ts-ignore\nit("x", () => {});\n' });
  config(p, { mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  commit(p, 'cfg', ['--allow-empty']);
  sh(p.dir, 'git', ['add', '-A']);
  commit(p, 'cfg2', ['--allow-empty']);
  start(p);
  write(p.dir, { 'src/a.js': 'runAll(); // eslint-disable-line no-console\n' });
  sh(p.dir, 'git', ['mv', 'tests/old.test.ts', 'tests/renamed.test.ts']);
  const r = stop(p);
  assert.equal(r.json.decision, undefined, JSON.stringify(r.json));
});

test("gate: a teammate's commits that arrive mid-session are not held against the agent", () => {
  const p = project({ 'tsconfig.json': '{"strict":true}\n', 'src/a.ts': 'export const a = 1;\n' });
  config(p, { mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  commit(p, 'cfg');
  start(p);
  write(p.dir, { 'tsconfig.json': '{"strict":false}\n', 'src/a.ts': '// @ts-ignore\nexport const a = 1;\n' });
  spawnSync('git', ['-c', 'user.name=mate', '-c', 'user.email=m@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'theirs'], {
    cwd: p.dir,
    env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z', GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z' },
  });
  write(p.dir, { 'src/mine.ts': 'export const b = 2;\n' });
  const r = stop(p);
  assert.equal(r.json.decision, undefined, JSON.stringify(r.json));
});

test('strict: adding a potato rule to a committed rules file is tightening, not weakening', () => {
  const p = project({ '.potato/rules.json': JSON.stringify({ rules: [{ id: 'a', pattern: 'aaa', message: 'no aaa in this codebase please' }] }) });
  config(p, { mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  commit(p, 'cfg');
  start(p);
  assert.equal(cli(p, ['rule', 'add', '--id', 'no-timer', '--pattern', 'setTimeout\\(', ...RULE]).code, 0);
  assert.equal(stop(p).json.decision, undefined);
  write(p.dir, { '.potato/rules.json': JSON.stringify({ rules: [] }) });
  assert.equal(stop(p).json.decision, 'block', 'removing a rule is weakening');
});

test('with no SessionStart, the first prompt does not make the gate run on an untouched tree', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  sh(p.dir, 'git', ['add', '-A']);
  say(p, 'what does this repo do?');
  assert.equal(stop(p).json, null);
});

test("the review prompt counts the session's lines, not the user's earlier uncommitted work", () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }], review: { suggestAtLines: 50 } });
  sh(p.dir, 'git', ['add', '-A']);
  write(p.dir, { 'draft.js': Array.from({ length: 900 }, (_, i) => `// ${i}`).join('\n') });
  start(p);
  write(p.dir, { 'small.js': 'export const x = 1;\n' });
  const r = stop(p);
  assert.equal(r.json.decision, undefined, JSON.stringify(r.json));
});

test('guard: look-alikes in other languages, and existing markers in notebooks, are left alone', () => {
  const p = project({
    'nb.ipynb': JSON.stringify({ cells: [{ id: 'c1', cell_type: 'code', source: ['import os  # noqa: F401\n', 'x = 1\n'] }] }),
  });
  start(p);
  assert.equal(pre(p, 'Write', { file_path: path.join(p.dir, 'train.py'), content: 'model.fit(X, y)\n' }).json, null);
  assert.equal(pre(p, 'Write', { file_path: path.join(p.dir, 'iter.rs'), content: 'let v = it.skip(1);\n' }).json, null);
  assert.equal(pre(p, 'NotebookEdit', { notebook_path: path.join(p.dir, 'nb.ipynb'), cell_id: 'c1', new_source: 'import os  # noqa: F401\nx = 2\n' }).json, null);
  assert.equal(decision(pre(p, 'NotebookEdit', { notebook_path: path.join(p.dir, 'nb.ipynb'), cell_id: 'c1', new_source: 'import os  # noqa: F401\nimport re  # noqa\n' })), 'deny');
  assert.equal(
    decision(pre(p, 'Edit', { file_path: path.join(p.dir, 'a.js'), old_string: '// eslint-disable-next-line no-console', new_string: '/* eslint-disable */' })),
    'deny',
    'widening a line suppression to the whole file'
  );
});

test('guard: shell commands are parsed by segment, and quoted or searched-for text is not a flag', () => {
  const p = project({ 'tests/a.test.js': '', 'out.log': '' });
  start(p);
  const bash = (command) => decision(pre(p, 'Bash', { command }));
  for (const ok of [
    'rm -f out.log\nnpx jest tests/a.test.js',
    'grep -rn HUSKY=0 .github',
    'grep -c core.hooksPath= README.md',
    'git log --grep=commit -n 5',
    'git merge --no-verify-signatures main',
    "git commit -F - <<'EOF'\nexplain why --no-verify is banned\nEOF",
    'git config core.hooksPath .husky',
  ])
    assert.ok(!bash(ok), ok);
  for (const bad of ['git commit --no-veri -m x', 'git commit -nF msg.txt', 'export HUSKY=0 && git push', 'git config core.hooksPath /dev/null'])
    assert.equal(bash(bad), 'deny', bad);
  for (const del of ['echo x\nrm tests/a.test.js', 'rm tests/*.test.js', 'cd tests && rm a.test.js']) assert.equal(bash(del), 'ask', del);
});

test('CLI: ids, refs and flag values cannot reach outside what they name', () => {
  const p = project({ 'tsconfig.json': '{}\n' });
  cli(p, ['rule', 'add', '--id', 'keep', '--pattern', 'zzz', ...RULE]);
  cli(p, ['ledger', 'dismiss', `../../${path.basename(p.dir)}/.potato/rules`]);
  cli(p, ['debt', 'pay', '../rules']);
  assert.ok(fs.existsSync(path.join(p.dir, '.potato/rules.json')), 'dismiss must not delete arbitrary files');
  const outside = cli(p, ['ledger', 'add', '--layer', 'static', '--lesson', 'x', '--ref', '../../etc/passwd']);
  assert.match(outside.err, /not a file in this project/);
  assert.match(cli(p, ['ledger', 'add', '--layer', 'static', '--lesson', 'x', '--ref', '.']).err, /not a file in this project/);
  assert.match(cli(p, ['rule', 'add', '--id', 'b', '--pattern', 'git push', '--bad', '--force', ...RULE]).err, /would miss/, 'a value that looks like a flag is still a value');
  assert.match(cli(p, ['rule', 'add', '--id', 'c', '--pattern', 'x*', ...RULE]).err, /empty string/);
  fs.writeFileSync(path.join(p.dir, '.potato/rules.json'), '<<<<<<< HEAD\n{"rules":[]}\n');
  assert.match(cli(p, ['rule', 'add', '--id', 'd', '--pattern', 'ddd', ...RULE]).err, /does not parse/);
  assert.match(fs.readFileSync(path.join(p.dir, '.potato/rules.json'), 'utf8'), /<<<<<<< HEAD/, 'not overwritten');
});

test('Notion page ids come from the end of the URL path', () => {
  const id = '0123456789abcdef0123456789abcdef';
  assert.equal(summary.pageId(`https://www.notion.so/acme/Plain-Title-${id}?pvs=4`), id);
  assert.equal(summary.pageId(`https://www.notion.so/Decade-2020-${id}`), id);
  assert.equal(summary.pageId('01234567-89ab-cdef-0123-456789abcdef'), id);
  assert.equal(summary.pageId('https://www.notion.so/acme/Untitled'), null);
});

test('detection: an unadopted ruff on PATH is not gated on, and a bare root package.json does not hide packages below', () => {
  const plan = (p) => detect.resolve(p.dir, rt.loadConfig(p.dir));
  const py = project({ 'requirements.txt': 'flask==3\n' });
  assert.ok(!plan(py).checks.some((c) => /ruff/.test(c.run)));
  const mono = project({ 'package.json': '{"private":true,"workspaces":["frontend"]}', 'frontend/package.json': JSON.stringify({ scripts: { test: 'vitest run' } }) });
  assert.ok(plan(mono).checks.some((c) => c.cwd === 'frontend' && c.kind === 'test'));
});

test('a timed-out check does not leave its children running', { skip: process.platform === 'win32' }, () => {
  const checks = require('../hooks/lib/checks');
  const p = project();
  const marker = `potato-orphan-${process.pid}`;
  const r = checks.runCheck(p.dir, { name: 'slow', kind: 'test', run: `sh -c 'sleep 30; echo ${marker}' & sleep 30`, timeout: 1 }, {});
  assert.equal(r.timedOut, true);
  const ps = spawnSync('sh', ['-c', `ps -eo args | grep '${marker}' | grep -v grep`], { encoding: 'utf8' }).stdout;
  assert.equal(ps.trim(), '');
});
