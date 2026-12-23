'use strict';
// A rule whose pattern can take almost forever is stopped, named, and never passed off as clean.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { project, write, hook, cli, start, config, sh, PASS } = require('./helpers');

const RUNAWAY = `${'a'.repeat(40)}!\n`; // years for (a+)+$
const RULES = JSON.stringify({
  rules: [
    { id: 'runaway', pattern: '(a+)+$', message: 'No trailing a.' },
    { id: 'no-var', pattern: '^var ', message: 'Use const.' },
  ],
});
const STOPPED = /rule "runaway" was stopped after 2 s at a\.js:2, .*For the human: rewrite its pattern in \.potato\/rules\.json/;
const setup = () => {
  const p = project({ 'a.js': 'let ok;\n', '.potato/rules.json': RULES, '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  start(p);
  return p;
};
const gate = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop' });
const edit = (p) => hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.dir, 'a.js') } });

test('gate: a runaway rule is told to the human once per file, does not block, and the other rules still run', () => {
  const p = setup();
  write(p.dir, { 'a.js': `let ok;\n${RUNAWAY}` });
  const first = gate(p);
  assert.equal(first.json.decision, undefined, 'the agent is not held to a rule it did not write');
  assert.match(first.json.systemMessage, STOPPED);
  assert.match(first.json.systemMessage, /✓ unit/);

  write(p.dir, { 'a.js': `let ok;\n${RUNAWAY}var x;\n` });
  const second = gate(p);
  assert.equal(second.json.decision, 'block');
  assert.match(second.json.reason, /a\.js:3 {2}\[no-var\]/);
  assert.doesNotMatch(JSON.stringify(second.json), /runaway/, 'once per file, and never to the agent');
});

test('edit hook: a runaway rule is told to the human and does not block the edit', () => {
  const p = setup();
  write(p.dir, { 'a.js': `let ok;\n${RUNAWAY}` });
  const r = edit(p);
  assert.deepEqual(Object.keys(r.json), ['systemMessage']);
  assert.match(r.json.systemMessage, STOPPED);
});

test('potato check and the vendored CI runner fail on a runaway rule, and keep what was found', () => {
  const p = setup();
  assert.equal(cli(p, ['init']).code, 0);
  write(p.dir, { 'a.js': `let ok;\n${RUNAWAY}var x;\n` });
  const check = cli(p, ['check']);
  assert.equal(check.code, 1);
  assert.match(check.err, STOPPED);
  const base = sh(p.dir, 'git', ['rev-parse', 'HEAD']).trim();
  const ci = spawnSync(process.execPath, [path.join('.potato', 'check.js'), '--base', base], { cwd: p.dir, encoding: 'utf8', timeout: 300000 });
  assert.equal(ci.status, 2);
  assert.match(ci.stderr, STOPPED);
  assert.match(ci.stderr, /a\.js:3 {2}\[no-var\]/);
});

test('rule add refuses a pattern that can run away, also behind a prefix, and takes ordinary ones', () => {
  const p = project();
  config(p, {});
  const add = (id, pattern, bad) => cli(p, ['rule', 'add', '--id', id, '--pattern', pattern, '--message', 'Write this some other way, please.', '--bad', bad]);
  assert.match(add('a', '(a+)+$', 'caa').err, /almost forever/);
  assert.match(add('b', 'TODO: (\\w+\\s?)*\\.$', 'TODO: fix it later.').err, /almost forever/);
  assert.ok(!fs.existsSync(path.join(p.dir, '.potato/rules.json')), 'nothing was saved');
  for (const [id, pattern, bad] of [
    ['c', '^\\s*import .* from .*lodash.*;?\\s*$', "import { debounce } from 'lodash';"],
    ['d', '\\bconsole\\.(?:log|debug)\\(.*\\)', `console.log("${'x'.repeat(5000)}")`],
    ['e', '(?:[a-z]+\\.)+unwrap\\(\\)', 'self.inner.value.unwrap()'],
  ]) {
    const r = add(id, pattern, bad);
    assert.equal(r.code, 0, r.err);
  }
});
