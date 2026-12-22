'use strict';
// 0.5.0: a green run is not repeated, a long session sees the whole suite again, state survives compaction,
// the human is told what is worth a glance, and potato's own cost in context is on record.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, project, write, hook, cli, start, config, sh, PASS, FAIL } = require('./helpers');
const lintgaps = require('../hooks/lib/lintgaps');
const notes = require('../hooks/lib/notes');
const rt = require('../hooks/lib/runtime');

const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop', stop_hook_active: false });
const pre = (p, command, extra) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command, ...(extra || {}) } });
const ran = (p, command, response) =>
  hook(p, 'potato-shrink.js', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: 'ok', stderr: '', interrupted: false, isImage: false, ...(response || {}) } });
// A check that leaves a mark outside the repository each time it really runs.
const marks = (letter) => `node -e "require('fs').appendFileSync(process.env.POTATO_STATE_DIR+'/runs.log','${letter}')"`;
const log = (p) => {
  try {
    return fs.readFileSync(path.join(p.state, 'runs.log'), 'utf8');
  } catch {
    return '';
  }
};
const say = (r) => (r.json && r.json.systemMessage) || '';

test('reuse: what potato doctor ran green on this exact tree is not run again; any change since, and it is', () => {
  const p = project({ 'src/a.js': 'a\n' });
  const unit = marks('U');
  config(p, { checks: [{ name: 'unit', kind: 'test', run: unit }] });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);

  write(p.dir, { 'src/a.js': 'b\n' });
  assert.equal(cli(p, ['doctor']).code, 0);
  assert.equal(log(p), 'U');
  assert.match(say(stop(p)), /✓ unit \(doctor run, reused\)/);
  assert.equal(log(p), 'U', 'the gate did not run the check a second time');

  write(p.dir, { 'src/a.js': 'c\n' });
  cli(p, ['doctor']);
  write(p.dir, { 'src/a.js': 'd\n' }); // an edit after the run
  assert.doesNotMatch(say(stop(p)), /reused/);
  assert.equal(log(p), 'UUU', 'doctor once, then the gate again on the tree that moved');

  // The same check under another command is another check.
  write(p.dir, { 'src/a.js': 'e\n' });
  cli(p, ['doctor']);
  config(p, { checks: [{ name: 'unit', kind: 'test', run: marks('V') }] });
  stop(p);
  assert.match(log(p), /V$/);

  const off = project({ 'src/a.js': 'a\n' });
  config(off, { checks: [{ name: 'unit', kind: 'test', run: unit }], gate: { reuse: false } });
  sh(off.dir, 'git', ['add', '-A']);
  start(off);
  write(off.dir, { 'src/a.js': 'b\n' });
  cli(off, ['doctor']);
  stop(off);
  assert.equal(log(off), 'UU', 'gate.reuse: false always runs');
});

test('reuse: nothing the agent types in a shell can stand in for a run (three holes found in review)', () => {
  // The first design inferred a green run from the command text and from PostToolUse arriving. Review showed
  // `echo potato doctor` matched, that diff and grep reach PostToolUse with a non-zero exit, and that a check
  // which fails only under the gate's CI=1 was reused from a shell where CI is unset.
  const p = project({ 'src/a.js': 'a\n' });
  const ci = `node -e "process.exit(process.env.CI ? 1 : 0)"`;
  config(p, { checks: [{ name: 'unit', kind: 'test', run: ci }] });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);
  write(p.dir, { 'src/a.js': 'b\n' });
  for (const command of [ci, 'echo potato doctor', 'git status # then potato doctor', 'true || potato doctor']) {
    pre(p, command);
    ran(p, command, { returnCodeInterpretation: 'No matches found' });
  }
  const r = stop(p);
  assert.equal(r.json.decision, 'block', 'the gate ran the check itself, with its own environment');
  assert.doesNotMatch(r.json.reason, /reused/);
  assert.equal(cli(p, ['doctor']).code, 1, 'doctor runs it the same way, so a red check is never recorded as green');
  write(p.dir, { 'src/a.js': 'c\n' });
  assert.equal(stop(p).json.decision, 'block');
});

test('fullEvery: after that many scoped green gates, the next gate runs the whole suite again', () => {
  const p = project({ 'src/a.js': 'a\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: marks('F'), scoped: `${marks('S')} {files}` }], gate: { fullEvery: 2 } });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);
  for (const body of ['b', 'c', 'd', 'e', 'f']) {
    write(p.dir, { 'src/a.js': `${body}\n` });
    assert.equal(stop(p).json.decision, undefined);
  }
  assert.equal(log(p), 'FSSFS', 'full first, two scoped, full again, then scoped');
});

test('stuck: the same failures after a change are named as such, once, with where to look', () => {
  const p = project({ 'src/a.js': 'a\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);
  write(p.dir, { 'src/a.js': 'b\n' });
  const first = stop(p);
  assert.equal(first.json.decision, 'block');
  assert.doesNotMatch(first.json.reason, /exactly the failures/);
  write(p.dir, { 'src/a.js': 'c\n' });
  const second = stop(p);
  assert.match(second.json.reason, /exactly the failures from before your last change/);
  assert.match(second.json.reason, /git diff [0-9a-f]{10}/);
  assert.match(second.json.reason, /attempt 2\/5/, 'the attempt budget is unchanged');
  write(p.dir, { 'src/a.js': 'd\n' });
  const third = stop(p);
  assert.equal(third.json.decision, 'block');
  assert.doesNotMatch(third.json.reason, /exactly the failures/, 'said once, not on every block after');
});

test('notes: changed expectations, hollow tests, deletions and debris are mentioned to the human once, and never block', () => {
  const p = project({
    'src/a.js': 'exports.f = () => 1;\n',
    'src/old.js': 'exports.g = () => 2;\n',
    'tests/a.test.js': "const assert = require('assert');\ntest('f', () => {\n  assert.equal(f(), 1);\n});\n",
  });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'config']);
  start(p);
  write(p.dir, {
    'src/a.js': 'exports.f = () => {\n  debugger;\n  return 2;\n};\n',
    'tests/a.test.js': "const assert = require('assert');\ntest('f', () => {\n  assert.equal(f(), 2);\n});\n",
    'tests/b.test.js': "test('g runs', () => {\n  g();\n});\n",
    'src/a.js.orig': 'exports.f = () => 1;\n',
  });
  fs.rmSync(path.join(p.dir, 'src/old.js'));
  const r = stop(p);
  assert.equal(r.json.decision, undefined);
  const msg = say(r);
  assert.match(msg, /assertions changed or removed in existing tests: tests\/a\.test\.js/);
  assert.match(msg, /new tests with no assertion: tests\/b\.test\.js/);
  assert.match(msg, /source files deleted: src\/old\.js/);
  assert.match(msg, /left behind: src\/a\.js\.orig, debugger at src\/a\.js:2/);
  write(p.dir, { 'src/a.js': 'exports.f = () => {\n  debugger;\n  return 3;\n};\n' });
  assert.doesNotMatch(say(stop(p)), /assertions changed|no assertion|deleted/, 'a note repeated every turn stops being read');

  // A test added beside untouched ones, and an ordinary edit, say nothing.
  const quiet = project({ 'src/a.js': 'exports.f = () => 1;\n', 'tests/a.test.js': "test('f', () => {\n  assert.equal(f(), 1);\n});\n" });
  config(quiet, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  start(quiet);
  write(quiet.dir, { 'src/a.js': 'exports.f = () => 1; // same\n', 'tests/c.test.js': "test('f again', () => {\n  expect(f()).toBe(1);\n});\n" });
  assert.doesNotMatch(say(stop(quiet)), /Worth your eye|left behind/);
});

test('compaction: the files changed, the gate result and open corrections come back from disk afterwards', () => {
  const p = project({ 'src/a.js': 'a\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  const ctx = (r) => (r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.additionalContext) || '';
  assert.doesNotMatch(ctx(start(p)), /Carried across compaction/);
  write(p.dir, { 'src/a.js': 'b\n', 'src/new.js': 'n\n' });
  stop(p);
  hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: 'carry on' });
  hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: 'No, I already told you: never use a timer for that.' });

  const before = hook(p, 'potato-compact.js', { hook_event_name: 'PreCompact', trigger: 'auto' });
  assert.match(before.json.unparsed, /^Keep these facts in the summary/, 'plain text: PreCompact stdout is instructions for the summary');
  assert.match(before.json.unparsed, /Changed this session: .*src\/a\.js.*src\/new\.js/);

  const after = ctx(hook(p, 'potato-activate.js', { hook_event_name: 'SessionStart', source: 'compact' }));
  assert.match(after, /Carried across compaction by potato/);
  assert.match(after, /Changed this session: .*src\/a\.js/);
  assert.match(after, /Last gate: green/);
  assert.match(after, /Open correction c-\w+: "No, I already told you/);
  assert.equal(after.split('Carried across compaction')[1].split('\n').length <= 6, true, 'a handful of lines, not a second summary');
});

test('rule gaps: useful lint rules that are switched off are found from the linter config', () => {
  const rules = (list) => list.map((g) => g.rule);
  assert.deepEqual(rules(lintgaps.ruffGaps('[lint]\nselect = ["E", "F"]\n', false)), ['BLE001', 'S110', 'T100']);
  assert.deepEqual(rules(lintgaps.ruffGaps('line-length = 100\n', false)), ['BLE001', 'S110', 'T100'], 'the default selection is E4, E7, E9 and F');
  assert.deepEqual(rules(lintgaps.ruffGaps('select = ["ALL"]\nignore = [\n  "E722",\n]\n', false)), ['E722']);
  assert.deepEqual(rules(lintgaps.ruffGaps('select = ["F"]\nextend-select = ["E7", "BLE", "S", "T10"]\n', false)), []);
  assert.deepEqual(
    rules(lintgaps.ruffGaps('[tool.flake8]\nselect = ["ALL"]\n\n[tool.ruff.lint]\nselect = ["E", "F", "BLE", "S110"]\n', true)),
    ['T100'],
    'only the ruff tables of pyproject.toml are read'
  );
  assert.deepEqual(
    rules(lintgaps.eslintGaps({ 'no-empty': [2], 'no-debugger': 'off', 'no-unused-vars': [0], '@typescript-eslint/no-unused-vars': ['error'], '@typescript-eslint/no-explicit-any': [0] })),
    ['no-debugger', '@typescript-eslint/no-explicit-any']
  );
  assert.deepEqual(rules(lintgaps.eslintGaps({ 'no-empty': 2, 'no-debugger': 2, 'no-unused-vars': 1 })), [], 'TypeScript rules are not asked of a project without them');
  assert.deepEqual(rules(lintgaps.golangciGaps('linters:\n  disable:\n    - govet\n    - errcheck\n')), ['errcheck']);
  assert.deepEqual(rules(lintgaps.golangciGaps('linters:\n  disable-all: true\n  enable:\n    - errcheck\n')), []);
  assert.deepEqual(rules(lintgaps.golangciGaps('run:\n  timeout: 5m\n')), []);

  const p = project({ 'ruff.toml': 'select = ["E", "F"]\n', 'app.py': 'x = 1\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  const gaps = cli(p, ['doctor', '--rules']);
  assert.equal(gaps.code, 0);
  assert.match(gaps.out, /rule gap: ruff BLE001 is off \(/);
  assert.match(gaps.out, /at no cost in context/);
  assert.doesNotMatch(cli(p, ['doctor']).out, /rule gap/, 'an agent checking its work with doctor is not told about them every time');

  // Both of these were slow enough to matter before review: one quadratic, one exponential. Each takes a
  // few milliseconds; the bound is timed in this process, so it measures them, not git or node starting up
  // under the load of the rest of the suite.
  const blank = project({ 'tests/big.test.js': `${'\n'.repeat(150000)}test('x', () => {\n  f();\n});\n` });
  config(blank, { checks: [{ name: 'unit', kind: 'test', run: PASS }], review: { suggestAtLines: 0 } });
  start(blank);
  write(blank.dir, { 'tests/new.test.js': `${'\n'.repeat(150000)}test('y', () => {\n  f();\n});\n` });
  const t0 = Date.now();
  assert.deepEqual(rules(lintgaps.golangciGaps(`linters:\n  disable:\n${'    - govet\n\n'.repeat(40)}    - errcheck\n`)), ['errcheck']);
  const glance = notes.collect(blank.dir, null, [{ path: 'tests/new.test.js', code: 'A' }], [], rt.loadConfig(blank.dir));
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
  assert.match(glance.join('\n'), /new tests with no assertion: tests\/new\.test\.js/);
  // And the gate says it, end to end.
  assert.match(say(stop(blank)), /new tests with no assertion: tests\/new\.test\.js/);
});

test('tokens: what potato hands the model is counted per session, reported by doctor --tokens and shown on the status line', () => {
  const p = project({ 'src/a.ts': 'export const a = 1;\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  assert.match(cli(p, ['doctor', '--tokens']).out, /No session on record/);
  start(p);
  hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(p.dir, 'src/a.ts'), content: '// @ts-ignore\nexport const a = 1;\n' } });
  const long = Array.from({ length: 900 }, (_, i) => `line ${i} of the output`).join('\n');
  hook(p, 'potato-shrink.js', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'ls -R' }, tool_response: { stdout: long, stderr: '', interrupted: false, isImage: false } });

  const report = cli(p, ['doctor', '--tokens']).out;
  assert.match(report, /session s1/);
  assert.match(report, /activate\s+\d+ chars {2}about [\d,]+ tokens {2}\(1 time\)/);
  assert.match(report, /guard\s+\d+ chars/);
  assert.match(report, /folded\s+\d+ chars {2}about [\d,]+ tokens kept out of context/);
  assert.doesNotMatch(report, /unit/, 'the report does not run the checks');

  const line = (args, input) =>
    spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'potato-statusline.js'), ...args], {
      cwd: p.dir,
      input: JSON.stringify({ session_id: p.sid, cwd: p.dir, ...input }),
      encoding: 'utf8',
      env: { ...process.env, POTATO_STATE_DIR: p.state },
    }).stdout;
  const snap = JSON.parse(line(['--json'], {}));
  assert.equal(snap.mode, 'gate');
  assert.ok(snap.addedTokens > 100 && snap.foldedTokens > 1000);
  const text = line([], { cost: { total_cost_usd: 4.126 }, context_window: { used_percentage: 41.4 } });
  assert.match(text, /potato gate/);
  assert.match(text, /\$4\.13/);
  assert.match(text, /ctx 41%/);
  assert.match(text, /potato \+\d+(\.\d)?k? −\d+(\.\d)?k folded tok/);
  assert.doesNotMatch(line([], {}), /\$|ctx/, 'no cost segment when Claude Code sends no figures');
});

test('gate: rules that cannot be read are told to the human once per session, whatever the result, and never crash it', () => {
  for (const [content, mode, check] of [
    ['null', 'gate', PASS],
    ['{"rule":[]}', 'advise', FAIL],
  ]) {
    const p = project({ 'src/a.js': 'a\n', '.potato/rules.json': content });
    config(p, { mode, checks: [{ name: 'unit', kind: 'test', run: check }] });
    sh(p.dir, 'git', ['add', '-A']);
    sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'config']);
    start(p);
    write(p.dir, { 'src/a.js': 'b\n' });
    const first = stop(p);
    assert.doesNotMatch(first.stderr, /crashed/, content);
    assert.match(say(first), /potato: \.potato\/rules\.json: must be an object with a "rules" array\. Those rules are not being checked/, content);
    if (mode === 'gate') assert.match(say(first), /✓ unit/, 'the rest of the gate still ran');
    else assert.match(JSON.stringify(first.json), /RED/, 'the advise-mode red result carries it too');
    write(p.dir, { 'src/a.js': 'c\n' });
    assert.doesNotMatch(say(stop(p)), /rules\.json/, 'said once per session');
  }
});

test('gate: the unreadable-rules note holds "once" without a SessionStart, and says nothing when potato is off', () => {
  const p = project({ 'src/a.js': 'a\n', '.potato/rules.json': '{"rule":[]}' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  const says = [stop(p), stop(p), stop(p)].map((r) => /rules\.json/.test(say(r)));
  assert.deepEqual(says, [true, false, false]);

  const off = project({ 'src/a.js': 'a\n', '.potato/rules.json': '{"rule":[]}' });
  config(off, { mode: 'off', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  start(off);
  write(off.dir, { 'src/a.js': 'b\n' });
  assert.equal(stop(off).json, null);
});

test('gate: an older vendored runner is told to the human once per session, and nothing is said without one', () => {
  // \r first: this file may be checked out with CRLF, and . does not match \r.
  const unmarked = fs.readFileSync(path.join(ROOT, 'hooks', 'lib', 'rules.js'), 'utf8').replace(/\r/g, '').replace(/^const RUNNER = .*\n/m, '');
  assert.doesNotMatch(unmarked, /RUNNER = '[0-9]/, 'the fixture really is unmarked');
  const STALE = /potato: \.potato\/check\.js is the rule runner from a potato from before 0\.6\.13; this plugin's is [\d.]+, so CI checks rules differently from the hooks\. For the human: run `node "[^"]+\/cli\/potato\.js" init`/;
  const p = project({ 'src/a.js': 'a\n', '.potato/check.js': unmarked });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  start(p);
  write(p.dir, { 'src/a.js': 'b\n' });
  const first = stop(p);
  assert.match(say(first), STALE);
  write(p.dir, { 'src/a.js': 'c\n' });
  assert.doesNotMatch(say(stop(p)), /check\.js/, 'once per session');

  // On a red Stop the human hears it, and the reason the model reads says nothing of it.
  const red = project({ 'src/a.js': 'a\n', '.potato/check.js': unmarked });
  config(red, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  start(red);
  write(red.dir, { 'src/a.js': 'b\n' });
  const blocked = stop(red);
  assert.equal(blocked.json.decision, 'block');
  assert.match(say(blocked), STALE);
  assert.doesNotMatch(blocked.json.reason, /check\.js|potato\.js" init/, 'never handed to the model');

  const off = project({ 'src/a.js': 'a\n', '.potato/check.js': unmarked });
  config(off, { mode: 'off', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  start(off);
  write(off.dir, { 'src/a.js': 'b\n' });
  assert.equal(stop(off).json, null);

  const none = project({ 'src/a.js': 'a\n' });
  config(none, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  start(none);
  write(none.dir, { 'src/a.js': 'b\n' });
  assert.doesNotMatch(say(stop(none)), /check\.js/);
});

test('gate: rule add on a rules file with a byte-order mark only tightens, so strict mode stays green', () => {
  const RULE = { id: 'no-timer', pattern: 'setTimeout[(]', message: 'Await the event instead of a timer.' };
  const p = project({ 'src/a.js': 'a\n', '.potato/rules.json': String.fromCharCode(0xfeff) + JSON.stringify({ rules: [RULE] }) });
  config(p, { mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'config']);
  start(p);
  const add = cli(p, ['rule', 'add', '--id', 'no-x', '--pattern', 'xyz', '--message', 'Use the helper instead of xyz here.', '--bad', 'xyz()']);
  assert.equal(add.code, 0, add.err);
  const r = stop(p);
  assert.notEqual(r.json && r.json.decision, 'block', r.json && r.json.reason);
  assert.doesNotMatch(say(r), /check config changed/);
});

test('notes: a test moved with git mv or a plain mv and stripped of an assertion is named, as one edited in place is', () => {
  // Enough lines that git still pairs the move after one is removed.
  const lines = ['assert.ok(ready);', 'assert.ok(ready);', ...[1, 2, 3, 4, 5, 6].map((n) => `assert.equal(f(${n}), ${n * 2});`)];
  const body = (ls) => `test('f', () => {\n${ls.map((l) => `  ${l}`).join('\n')}\n});\n`;
  const without = (i) => body(lines.filter((_, j) => j !== i));
  const NOTE = /assertions changed or removed in existing tests: tests\/b\.test\.js/;
  const CFG = JSON.stringify({ checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  // No note, and for the right reason: the gate ran green and git paired the move (an unpaired one is "tests deleted").
  const quiet = (out, why) => {
    assert.match(out, /^potato ✓ unit/, `${why}: the gate ran green`);
    assert.doesNotMatch(out, /assertions changed|tests deleted|crashed/, why);
  };
  const commit = (dir, msg, ...extra) => sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', msg, ...extra]);
  const moved = (how, after, before, autocrlf) => {
    const p = project({ 'tests/a.test.js': before || body(lines), '.potato/config.json': CFG });
    if (autocrlf) {
      // Store the base version under this setting, whatever the machine's own is.
      sh(p.dir, 'git', ['config', 'core.autocrlf', autocrlf]);
      sh(p.dir, 'git', ['add', '--renormalize', '.']);
      commit(p.dir, 'line endings', '--allow-empty');
    }
    start(p);
    if (how === 'plain') fs.renameSync(path.join(p.dir, 'tests/a.test.js'), path.join(p.dir, 'tests/b.test.js'));
    else sh(p.dir, 'git', ['mv', 'tests/a.test.js', 'tests/b.test.js']);
    write(p.dir, { 'tests/b.test.js': after });
    if (how === 'committed') {
      sh(p.dir, 'git', ['add', '-A']);
      commit(p.dir, 'move');
    }
    return say(stop(p));
  };

  assert.match(moved('git', without(4)), NOTE, 'git mv');
  assert.match(moved('plain', without(4)), NOTE, 'plain mv');
  assert.match(moved('committed', without(4)), NOTE, 'a move the session committed');
  assert.match(moved('plain', without(0)), NOTE, 'one of two identical assertions removed');
  quiet(moved('plain', body(lines)), 'a move alone');
  quiet(moved('plain', body([...lines, 'assert.ok(done);'])), 'an assertion added');
  // Line endings are not assertions: a Windows editor writing CRLF over an LF file (autocrlf on, so git
  // still pairs the move), and an editor dropping a stray CRLF the repository stored (autocrlf off).
  quiet(moved('plain', body(lines).split('\n').join('\r\n'), body(lines), 'true'), 'CRLF written');
  const stray = body(lines).replace('assert.equal(f(3), 6);\n', 'assert.equal(f(3), 6);\r\n');
  quiet(moved('plain', body(lines), stray, 'false'), 'stray CRLF dropped');
  // A file too large to read now says nothing either way, rather than "every assertion removed".
  // One long line, so the change stays small in lines.
  const big = `${body(lines)}// ${'x'.repeat(2200000)}\n`;
  quiet(moved('git', big.replace('  assert.equal(f(5), 10);\n', ''), big), 'unreadable now');

  // A directory of tests moved costs git one call for all their old versions, not one each.
  const dir = project({ 'tests/a.test.js': body(lines), 'tests/c.test.js': body(lines).replace(/f\(/g, 'g('), '.potato/config.json': CFG });
  start(dir);
  fs.renameSync(path.join(dir.dir, 'tests'), path.join(dir.dir, 'spec'));
  write(dir.dir, { 'spec/a.test.js': without(4), 'spec/c.test.js': without(4).replace(/f\(/g, 'g(') });
  const trace = path.join(dir.state, 'trace.txt');
  const both = say(hook(dir, 'potato-gate.js', { hook_event_name: 'Stop' }, { GIT_TRACE: trace }));
  assert.match(both, /assertions changed or removed in existing tests: spec\/a\.test\.js, spec\/c\.test\.js/);
  assert.equal(fs.readFileSync(trace, 'utf8').match(/cat-file.*--batch/g).length, 1, 'one call for both');

  // With potato in a subdirectory, the note names the path from there.
  const top = project({ 'pkg/tests/a.test.js': body(lines), 'pkg/.potato/config.json': JSON.stringify({ checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  const p = { ...top, dir: path.join(top.dir, 'pkg') };
  start(p);
  sh(p.dir, 'git', ['mv', 'tests/a.test.js', 'tests/b.test.js']);
  write(p.dir, { 'tests/b.test.js': without(4) });
  assert.match(say(stop(p)), NOTE);
});

test('notes: assertions removed from tests edited in place are named whatever the count, length or spelling of their paths', () => {
  const before = "test('f', () => {\n  assert.equal(f(1), 2);\n  assert.ok(ready);\n});\n";
  const lost = "test('f', () => {\n  assert.ok(ready);\n});\n";
  const CFG = JSON.stringify({ checks: [{ name: 'unit', kind: 'test', run: PASS }] });

  // Past 200 files, under paths that together pass Windows' 32,767-character command line (the old git
  // diff took them all as arguments and, past it, said nothing at all).
  const deep = `tests/${'a'.repeat(60)}/${'b'.repeat(60)}/`;
  const many = Array.from({ length: 201 }, (_, i) => `${deep}case_${String(i).padStart(3, '0')}_${'c'.repeat(40)}.test.js`);
  const big = project(Object.fromEntries(many.map((f) => [f, before])));
  write(big.dir, Object.fromEntries(many.map((f) => [f, lost])));
  const base = sh(big.dir, 'git', ['rev-parse', 'HEAD']).trim();
  const note = notes.collect(big.dir, base, many.map((f) => ({ path: f, code: 'M' })), [], rt.loadConfig(big.dir)).join('\n');
  assert.match(note, /assertions changed or removed in existing tests: .*case_000_.* and 196 more\./);

  // Through the gate: names git quotes or ends with a tab in a diff header come out as they are; an
  // assertion rewritten, one moved to another place, a test emptied and one too large to read now are
  // all named, as git's diff shows each; an unrelated edit and a name with pathspec magic in it are not.
  const huge = `${before}// ${'x'.repeat(2200000)}\n`;
  const p = project({
    'tests/tést.test.js': before,
    'tests/a b.test.js': before,
    'tests/edit.test.js': before,
    'tests/order.test.js': before,
    'tests/empty.test.js': before,
    'tests/huge.test.js': huge,
    'tests/[e]dit.test.js': before,
    '.potato/config.json': CFG,
  });
  start(p);
  write(p.dir, {
    'tests/tést.test.js': lost,
    'tests/a b.test.js': lost,
    'tests/edit.test.js': before.replace('f(1), 2', 'f(1), 3'),
    'tests/order.test.js': "test('f', () => {\n  assert.ok(ready);\n  assert.equal(f(1), 2);\n});\n",
    'tests/empty.test.js': '',
    'tests/huge.test.js': huge.replace('  assert.ok(ready);\n', ''),
    'tests/[e]dit.test.js': `${before}// more\n`,
  });
  const msg = say(stop(p));
  assert.match(msg, /^potato ✓ unit/m);
  assert.match(msg, /assertions changed or removed in existing tests: tests\/a b\.test\.js, tests\/edit\.test\.js, tests\/empty\.test\.js, tests\/huge\.test\.js, tests\/order\.test\.js and 1 more\. Worth/);
  // The sixth, past what the note shows, is tést; [e]dit is not one.
  const rest = notes.collect(p.dir, sh(p.dir, 'git', ['rev-parse', 'HEAD']).trim(), ['tést', '[e]dit'].map((n) => ({ path: `tests/${n}.test.js`, code: 'M' })), [], rt.loadConfig(p.dir));
  assert.deepEqual(rest, ['assertions changed or removed in existing tests: tests/tést.test.js. Worth your eye.']);
});
