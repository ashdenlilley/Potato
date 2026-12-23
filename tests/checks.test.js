'use strict';
// A command that is cut short takes everything it started with it. In a file of its own because the limit on
// an edit sensor is a fixed 20 seconds, and test files run side by side.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, project, write, hook, start, config, FAIL, BEATS, assertBeatsStop } = require('./helpers');

// Starts the same child as slow.js, waits until it is running, then prints 1 MB at a time for as long as it is read.
const FLOOD = {
  ...BEATS,
  'flood.js': `require('child_process').spawn(process.execPath, ['beat.js'], { stdio: 'inherit' });
const mb = ('x'.repeat(1023) + '\\n').repeat(1024);
const more = () => process.stdout.write(mb, more);
const wait = setInterval(() => require('fs').existsSync('beats') && (clearInterval(wait), more()), 50);
setTimeout(() => process.exit(), 60000);`,
};

const edit = (p) => hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(p.dir, 'x.js'), content: '1\n' } });

test('an edit sensor that times out does not leave its children running', () => {
  const p = project(BEATS);
  config(p, { onEdit: [{ name: 'slow', glob: 'x.js', run: 'node slow.js' }] });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  const r = edit(p);
  assert.deepEqual([r.code, r.json], [0, null], 'a sensor that times out says nothing');
  assertBeatsStop(p);
});

test('an edit sensor that prints too much does not leave its children running', () => {
  const p = project(FLOOD);
  config(p, { onEdit: [{ name: 'flood', glob: 'x.js', run: 'node flood.js' }] });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  const r = edit(p);
  assert.deepEqual([r.code, r.json], [0, null]);
  assertBeatsStop(p);
});

test('a check that prints too much blocks and does not leave its children running', () => {
  const p = project(FLOOD);
  config(p, { checks: [{ name: 'unit', kind: 'test', run: 'node flood.js' }] });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  const r = hook(p, 'potato-gate.js', { hook_event_name: 'Stop' });
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /could not run: .*ENOBUFS/);
  assertBeatsStop(p);
});

test('the runner that keeps the limits on Windows ends the tree when it prints too much, and loses no output', () => {
  const tree = path.join(ROOT, 'hooks', 'lib', 'tree.js');
  const p = project(FLOOD);
  const run = (command, max) => spawnSync(process.execPath, [tree, '50000', command, String(max)], { cwd: p.dir, encoding: 'utf8', timeout: 60000, maxBuffer: max });
  assert.equal(run('node flood.js', 1024 * 1024).error.code, 'ENOBUFS');
  assertBeatsStop(p);
  const r = run('node -e "process.stdout.write(\'x\'.repeat(3e6)); process.exitCode = 3"', 3e6);
  assert.deepEqual([r.error, r.status, r.stdout.length], [undefined, 3, 3e6]);
});

test('an edit check that cannot start is told to the human and does not count against the edit; one that fails still does', () => {
  const p = project({ 'x.js': 'a\n' });
  const missing = { name: 'gone', glob: '*.js', run: 'no-such-linter {file}' };
  config(p, { onEdit: [missing] });
  start(p);
  const alone = edit(p).json;
  assert.equal(alone.decision, undefined);
  assert.match(alone.systemMessage, /edit check "gone" did not run: no-such-linter is not installed/);
  config(p, { onEdit: [missing, { name: 'real', glob: '*.js', run: FAIL }] });
  const both = edit(p).json;
  assert.equal(both.decision, 'block');
  assert.match(both.reason, /real:\nboom/);
  assert.doesNotMatch(both.reason, /no-such-linter/);
});
