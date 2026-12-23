'use strict';
// What people are told: that nothing was checked, that a check could not start, and where the gate stands now.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, project, write, hook, start, config, PASS, FAIL } = require('./helpers');

const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop', stop_hook_active: false }).json || {};
const statusline = (p, ...args) =>
  spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'potato-statusline.js'), ...args], {
    input: JSON.stringify({ session_id: p.sid, cwd: p.dir }),
    encoding: 'utf8',
    env: { ...process.env, POTATO_STATE_DIR: p.state },
  }).stdout;
const gate = (p) => JSON.parse(statusline(p, '--json')).gate;
const unit = (run) => ({ checks: [{ name: 'unit', kind: 'test', run }] });

test('a project with no checks: said at session start, and at the first Stop even when that one blocks', () => {
  const p = project({ 'src/a.js': 'a\n' });
  assert.match(start(p).json.systemMessage, /^potato: no lint, type or test command was found, so nothing will be verified\. \/potato:init/);
  write(p.dir, { 'src/a.js': 'b\n' });
  const red = stop(p);
  assert.equal(red.decision, 'block', 'no test changed');
  assert.match(red.systemMessage, /nothing was checked, because no lint, type or test command was found/);
  assert.equal(gate(p).result, 'red');

  write(p.dir, { 'src/a.test.js': 'expect(1)\n' });
  assert.doesNotMatch(stop(p).systemMessage || '', /nothing was checked/, 'once per session');
  assert.deepEqual(gate(p), { result: 'unchecked', text: '○ nothing checked', failed: [] }, 'neither red nor green');

  const wired = project();
  config(wired, unit(PASS));
  assert.equal(start(wired).json.systemMessage, undefined);
});

test('the last gate result follows every outcome, including a pass that ran no check', () => {
  const p = project({ 'src/a.js': 'a\n' });
  config(p, unit(FAIL));
  start(p);
  write(p.dir, { 'README.md': 'docs\n' });
  stop(p);
  assert.equal(gate(p).result, 'unchecked', 'a docs-only change before any check ran');
  write(p.dir, { 'src/a.js': 'b\n' });
  stop(p);
  assert.equal(gate(p).text, '✗ red 1/5');
  write(p.dir, { 'src/a.js': 'a\n' });
  stop(p);
  assert.equal(gate(p).result, 'unchecked', 'the red change was undone');

  config(p, unit(PASS));
  write(p.dir, { 'src/a.js': 'c\n' });
  stop(p);
  write(p.dir, { 'README.md': 'more docs\n' });
  stop(p);
  assert.equal(gate(p).result, 'green', 'docs changed after the checks passed');
});

test('a red result in advise mode shows no attempt count', () => {
  const p = project();
  config(p, { mode: 'advise', ...unit(FAIL) });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  stop(p);
  assert.deepEqual(gate(p), { result: 'red', text: '✗ red', failed: ['unit'] });
  assert.doesNotMatch(statusline(p), /0\/0/);
});

test('a check that could not start says so and what to do, still blocks, and is still not verified', () => {
  const says = (text) => `node -e "console.error(process.argv[1]); process.exit(1)" "${text}"`;
  const needs = { 'package.json': '{"dependencies":{"left-pad":"1.0.0"}}', 'pnpm-lock.yaml': '', 'chk.js': 'require("left-pad");\n' };
  for (const [run, want, files] of [
    ['potato-no-such-tool --all', /potato-no-such-tool is not installed\. Install potato-no-such-tool/],
    [says('/usr/bin/python3: No module named pytest'), /pytest is not installed/],
    ['node chk.js', /packages are not installed\. Run `pnpm install`/, needs],
  ]) {
    const p = project(files);
    config(p, unit(run));
    start(p);
    write(p.dir, { 'x.js': '1\n' });
    const first = stop(p);
    assert.equal(first.decision, 'block', run);
    assert.match(first.reason, /^potato gate: NOT VERIFIED \(attempt 1\/5\)[\s\S]*✗ unit \(could not run\)/);
    assert.match(first.reason, want);
    assert.doesNotMatch(first.reason, /Fix the root cause/);
    const back = stop(p);
    assert.match(back.systemMessage, /a check still could not run after 1 attempt.*Not passing: unit \(could not run\)/);
    assert.match(back.systemMessage, want);
    assert.match(back.systemMessage, /This work is not verified\.$/);
    assert.equal(gate(p).result, 'released');
  }
});

test('a check that ran and failed is not excused by a line about something missing', () => {
  for (const [lines, files] of [
    [['not ok 1 - adds up', '/usr/bin/python3: No module named pytest']], // a named failure wins
    [["Cannot find module 'made-up'"], { 'package.json': '{"dependencies":{"left-pad":"1.0.0"}}' }], // never declared, so installing would not help
    [["ModuleNotFoundError: No module named 'app'"]], // the project's own module
  ]) {
    const p = project({ ...files, 'chk.js': `console.log(${JSON.stringify(lines.join('\n'))}); process.exit(1);\n` });
    config(p, unit('node chk.js'));
    start(p);
    write(p.dir, { 'x.js': '1\n' });
    assert.match(stop(p).reason, /^potato gate: RED[\s\S]*✗ unit {2}`/, lines[0]);
  }
});
