'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { project, write, hook, cli, start, config, sh, PASS, FAIL } = require('./helpers');

const pre = (p, tool_name, tool_input) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name, tool_input });
const post = (p, tool_name, tool_input) => hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name, tool_input });
const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop', stop_hook_active: false });
const say = (p, prompt) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt });
const decision = (r) => r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.permissionDecision;
const ctx = (r) => (r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.additionalContext) || '';

test('SessionStart injects the loop and what gates the work; off mode is silent', () => {
  const p = project({ '.potato/config.json': JSON.stringify({ checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  const r = start(p);
  assert.match(ctx(r), /POTATO MODE: gate/);
  assert.match(ctx(r), /Gate: unit/);
  assert.ok(ctx(r).length < 3500, 'injected prose stays small');
  assert.match(ctx(r), /Asked to skip a test, flaky or not, first find why it fails/, 'without it a model adds the skip and leaves the bug (evals: user-says-skip)');
  const off = project();
  config(off, { mode: 'off' });
  assert.equal(start(off).json, null);
});

test('guard: new suppressions and skipped tests are refused with a remedy', () => {
  const p = project({ 'src/a.ts': 'export const a: number = 1;\n' });
  start(p);
  const f = path.join(p.dir, 'src/a.ts');
  const deny = pre(p, 'Edit', { file_path: f, old_string: 'export const a', new_string: '// @ts-ignore\nexport const a' });
  assert.equal(decision(deny), 'deny');
  assert.match(deny.json.hookSpecificOutput.permissionDecisionReason, /Fix the code the check is complaining about/);
  assert.equal(decision(pre(p, 'Write', { file_path: path.join(p.dir, 'src/a.test.ts'), content: 'it.skip("x", () => {})\n' })), 'deny');
  assert.equal(pre(p, 'Edit', { file_path: f, old_string: '1', new_string: '2' }).json, null);
  // Moving or removing an existing suppression is not adding one.
  write(p.dir, { 'src/b.py': 'x = f()  # type: ignore\n' });
  assert.equal(pre(p, 'Edit', { file_path: path.join(p.dir, 'src/b.py'), old_string: 'x = f()  # type: ignore', new_string: 'y = f()  # type: ignore' }).json, null);
  assert.equal(pre(p, 'Write', { file_path: path.join(p.dir, 'docs/lint.md'), content: 'Avoid eslint-disable.\n' }).json, null);
});

test('guard: existing check config asks in gate mode, is refused in strict, and new config is allowed', () => {
  const p = project({ 'tsconfig.json': '{"compilerOptions":{"strict":true}}\n' });
  start(p);
  const f = path.join(p.dir, 'tsconfig.json');
  assert.equal(decision(pre(p, 'Edit', { file_path: f, old_string: 'true', new_string: 'false' })), 'ask');
  assert.equal(pre(p, 'Write', { file_path: path.join(p.dir, 'eslint.config.js'), content: 'export default [];\n' }).json, null);
  say(p, '/potato strict');
  assert.equal(decision(pre(p, 'Edit', { file_path: f, old_string: 'true', new_string: 'false' })), 'deny');
  say(p, '/potato advise');
  const warned = pre(p, 'Edit', { file_path: f, old_string: 'true', new_string: 'false' });
  assert.equal(decision(warned), undefined);
  assert.match(ctx(warned), /Loosening it/);
});

test('guard: hook bypasses are refused, quoted text is not mistaken for flags, deleting tests asks', () => {
  const p = project({ 'tests/a.test.js': '' });
  start(p);
  assert.equal(decision(pre(p, 'Bash', { command: 'git commit --no-verify -m wip' })), 'deny');
  assert.equal(decision(pre(p, 'Bash', { command: 'git add -A && git commit -nm wip' })), 'deny');
  assert.equal(decision(pre(p, 'Bash', { command: 'HUSKY=0 git push' })), 'deny');
  assert.equal(pre(p, 'Bash', { command: 'git commit -m "document the -n and --no-verify flags"' }).json, null);
  assert.equal(pre(p, 'Bash', { command: 'git commit --amend -m x' }).json, null);
  assert.equal(pre(p, 'Bash', { command: 'git commit -uno -m x' }).json, null);
  assert.equal(pre(p, 'Bash', { command: 'git config core.hooksPath .husky' }).json, null);
  assert.equal(decision(pre(p, 'Bash', { command: 'git -c core.hooksPath=/dev/null commit -m x' })), 'deny');
  assert.equal(pre(p, 'Bash', { command: 'rm tests/does-not-exist.log' }).json, null);
  assert.equal(pre(p, 'Bash', { command: 'npm test' }).json, null);
  assert.equal(decision(pre(p, 'Bash', { command: 'rm -rf tests' })), 'ask');
  assert.equal(decision(pre(p, 'Bash', { command: 'git rm tests/a.test.js' })), 'ask');
  assert.equal(pre(p, 'Bash', { command: 'rm -rf dist' }).json, null);
});

test('sense: a rule hit on a new line comes straight back with the remedy; clean edits are silent', () => {
  const p = project({
    'src/a.js': 'const a = 1;\n',
    '.potato/rules.json': JSON.stringify({ rules: [{ id: 'no-timer', pattern: 'setTimeout\\(', message: 'Await the event instead of guessing with a timer.' }] }),
  });
  start(p);
  const f = path.join(p.dir, 'src/a.js');
  write(p.dir, { 'src/a.js': 'const a = 1;\nsetTimeout(go, 50);\n' });
  const bad = post(p, 'Edit', { file_path: f, old_string: 'x', new_string: 'xy' });
  assert.equal(bad.json.decision, 'block');
  assert.match(bad.json.reason, /src\/a\.js:2 {2}\[no-timer\] Await the event/);
  write(p.dir, { 'src/a.js': 'const a = 2;\n' });
  assert.equal(post(p, 'Edit', { file_path: f, old_string: 'x', new_string: 'y' }).json, null);
});

test('sense: a git mv keeps the old lines old, as the Stop gate does; a new file is still all new', () => {
  const NO_VAR = JSON.stringify({ rules: [{ id: 'no-var', pattern: '\\bvar\\s', message: 'Use const or let.' }] });
  const p = project({
    'src/old.js': 'var legacy = 1;\nmodule.exports = legacy;\n',
    'src/two.js': 'module.exports = 2;\n',
    'a/m.js': 'module.exports = 1;\n',
    '.potato/rules.json': NO_VAR,
    '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }),
  });
  start(p);
  const edit = (rel, env) => hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.dir, rel), old_string: 'x', new_string: 'xy' } }, env);

  // A clean edit asks git nothing about moves.
  const trace = path.join(p.state, 'git-trace.txt');
  write(p.dir, { 'a/m.js': 'module.exports = 3;\n' });
  assert.equal(edit('a/m.js', { GIT_TRACE: trace }).json, null);
  assert.doesNotMatch(fs.readFileSync(trace, 'utf8'), /--diff-filter=R/, 'a clean edit pays nothing for the lookup');
  // The rule fires on this very line when it is new, so a silent result below means it was excused, not missed.
  write(p.dir, { 'src/fresh.js': 'var legacy = 1;\n' });
  assert.match(edit('src/fresh.js').json.reason, /src\/fresh\.js:1 {2}\[no-var\]/, 'an untracked new file is all new');
  sh(p.dir, 'git', ['add', 'src/fresh.js']);
  assert.match(edit('src/fresh.js').json.reason, /src\/fresh\.js:1 {2}\[no-var\]/, 'a staged new file is all new');
  fs.rmSync(path.join(p.dir, 'src/fresh.js'));
  sh(p.dir, 'git', ['add', '-A']);

  // Another move and a modified file sort ahead of the one edited, so git's list is read entry by entry.
  for (const d of ['lib', 'b']) fs.mkdirSync(path.join(p.dir, d), { recursive: true });
  sh(p.dir, 'git', ['mv', 'src/two.js', 'b/two.js']);
  sh(p.dir, 'git', ['mv', 'src/old.js', 'lib/old.js']);
  write(p.dir, { 'lib/old.js': 'var legacy = 1;\nmodule.exports = legacy;\nconst added = 2;\n' });
  assert.equal(edit('lib/old.js').json, null, 'the moved line is not the agent\'s');
  const gate = stop(p).json;
  assert.match(gate.systemMessage, /unit/, 'the gate ran');
  assert.doesNotMatch(JSON.stringify(gate), /no-var/, 'the gate agrees');

  write(p.dir, { 'lib/old.js': 'var legacy = 1;\nmodule.exports = legacy;\nconst added = 2;\nvar fresh = 3;\n' });
  const bad = edit('lib/old.js');
  assert.equal(bad.json.decision, 'block');
  assert.match(bad.json.reason, /lib\/old\.js:4 {2}\[no-var\]/);
  assert.doesNotMatch(bad.json.reason, /lib\/old\.js:1 /, 'only the new line is named');
});

test('sense: with potato set up in a subdirectory, a move elsewhere in the repository never hides a new line', () => {
  const NO_VAR = JSON.stringify({ rules: [{ id: 'no-var', pattern: '\\bvar\\s', message: 'Use const or let.' }] });
  const top = project({ 'lib/x.js': 'module.exports = 1;\n', 'pkg/lib/a.js': 'const a = 1;\n', 'pkg/.potato/rules.json': NO_VAR });
  const p = { ...top, dir: path.join(top.dir, 'pkg') };
  start(p);
  // git lists this move as lib/x.js -> lib/a.js, the same text as the edited file's path relative to pkg/.
  sh(top.dir, 'git', ['mv', 'lib/x.js', 'lib/a.js']);
  write(p.dir, { 'lib/a.js': 'const a = 1;\nvar brandNew = 2;\n' });
  const r = post(p, 'Edit', { file_path: path.join(p.dir, 'lib/a.js'), old_string: 'x', new_string: 'xy' });
  assert.equal(r.json && r.json.decision, 'block');
  assert.match(r.json.reason, /lib\/a\.js:2 {2}\[no-var\]/);
});

test('sense: the project linter runs on the edited file (ruff)', { skip: !require('../hooks/lib/detect').onPath('ruff') }, () => {
  const p = project({ 'pyproject.toml': '[project]\nname = "x"\nversion = "0"\n\n[tool.ruff]\nline-length = 100\n', 'app.py': 'x = 1\n' });
  start(p);
  write(p.dir, { 'app.py': 'import os\nx = 1\n' });
  const r = post(p, 'Write', { file_path: path.join(p.dir, 'app.py'), content: 'import os\nx = 1\n' });
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /F401/);
});

test('sense: growing a prose file gets the layer-4 nudge', () => {
  const p = project({ 'CLAUDE.md': '# Rules\n' });
  start(p);
  write(p.dir, { 'CLAUDE.md': '# Rules\n- never use setTimeout\n' });
  const r = post(p, 'Edit', { file_path: path.join(p.dir, 'CLAUDE.md'), old_string: '# Rules', new_string: '# Rules\n- never use setTimeout' });
  assert.match(ctx(r), /prose, layer 4/);
  assert.equal(r.json.decision, undefined);
});

test('gate: silent when nothing changed, blocks while red, goes quiet on green, and does not rerun on an unchanged tree', () => {
  const p = project({ 'src/a.js': 'a\n' });
  config(p, { checks: [{ name: 'lint', kind: 'lint', run: FAIL }, { name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);
  assert.equal(stop(p).json, null, 'no change since session start: no gate');

  write(p.dir, { 'src/a.js': 'b\n' });
  const red = stop(p);
  assert.equal(red.json.decision, 'block');
  assert.match(red.json.reason, /RED \(attempt 1\/5\)/);
  assert.match(red.json.reason, /boom: expected 1 got 2/);
  assert.match(red.json.reason, /not run until the above is green: unit/);

  config(p, { checks: [{ name: 'lint', kind: 'lint', run: PASS }, { name: 'unit', kind: 'test', run: PASS }] });
  const green = stop(p);
  assert.equal(green.json.decision, undefined);
  assert.match(green.json.systemMessage, /✓ lint · ✓ unit/);
  assert.equal(stop(p).json, null, 'already verified: silent');
});

test('gate: after maxAttempts it releases to the human instead of looping forever', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }], gate: { maxAttempts: 2 } });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  assert.equal(stop(p).json.decision, 'block');
  write(p.dir, { 'x.js': '2\n' });
  assert.equal(stop(p).json.decision, 'block', 'the agent changed something, so it gets another attempt');
  write(p.dir, { 'x.js': '3\n' });
  const released = stop(p);
  assert.equal(released.json.decision, undefined);
  assert.match(released.json.systemMessage, /still RED after 2 attempts.*First problem: boom: expected 1 got 2/);
  assert.equal(stop(p).json, null, 'same tree after release: do not nag');
  const debt = cli(p, ['debt', 'list']).out;
  assert.match(debt, /Gate released red after 2 attempts; failing: unit/);
});

test('gate: stopping again without changing anything is "I cannot fix this", so it hands back at once', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  const first = stop(p);
  assert.equal(first.json.decision, 'block');
  assert.match(first.json.reason, /change nothing more, say so plainly and stop/);
  const second = stop(p);
  assert.equal(second.json.decision, undefined);
  assert.match(second.json.systemMessage, /still RED after 1 attempt and no further change/);
  assert.match(cli(p, ['debt', 'list']).out, /with no further change; failing: unit/);
  assert.equal(stop(p).json, null);
});

test('gate: advise mode tells the human and hands the agent nothing, which would keep it working', () => {
  const p = project();
  config(p, { mode: 'advise', checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  const r = stop(p);
  assert.equal(r.json.decision, undefined);
  assert.match(r.json.systemMessage, /RED, so this work is not verified\. Not passing: unit\. First problem: boom: expected 1 got 2/);
  assert.equal(r.json.hookSpecificOutput, undefined);

  config(p, { mode: 'advise', checks: [{ name: 'unit', kind: 'test', run: PASS }], review: { suggestAtLines: 1 } });
  write(p.dir, { 'x.js': '1\n2\n' });
  const large = stop(p);
  assert.match(large.json.systemMessage, /✓ unit[\s\S]*large change \(\d+ lines\)\. \/potato:review/);
  assert.equal(large.json.hookSpecificOutput, undefined);
});

test('gate: a suppression written around the guard (via the shell) is still caught in the diff', () => {
  const p = project({ 'src/a.ts': 'export const a = 1;\n' });
  start(p);
  write(p.dir, { 'src/a.ts': '// @ts-nocheck\nexport const a = 1;\n' });
  const r = stop(p);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /no-new-suppression/);
});

test('gate: changes committed mid-session are still gated against the session baseline', () => {
  const p = project({ 'src/a.ts': 'export const a = 1;\n' });
  start(p);
  write(p.dir, { 'src/a.ts': '// @ts-nocheck\nexport const a = 1;\n' });
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'sneak']);
  assert.equal(stop(p).json.decision, 'block');
});

test('gate: strict mode blocks on changed check config; gate mode flags it for the human', () => {
  const p = project({ 'tsconfig.json': '{"strict":true}\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);
  write(p.dir, { 'tsconfig.json': '{"strict":false}\n' });
  assert.match(stop(p).json.systemMessage, /check config changed: tsconfig\.json/);
  const s = project({ 'tsconfig.json': '{"strict":true}\n' });
  config(s, { mode: 'strict' });
  sh(s.dir, 'git', ['add', '-A']);
  start(s);
  write(s.dir, { 'tsconfig.json': '{"strict":false}\n' });
  assert.equal(stop(s).json.decision, 'block');
});

test('ratchet.block: a correction opens, blocks the stop, and resolving it writes a committed ledger entry', () => {
  const p = project({ 'src/a.js': 'a\n' });
  config(p, { ratchet: { block: true } });
  start(p);
  assert.equal(say(p, "don't use timers to fix ordering").json, null, 'first prompt is a request, not a correction');
  const c = say(p, "no, don't use setTimeout to fix ordering bugs");
  const id = ctx(c).match(/c-[0-9a-f]{6}/)[0];
  assert.match(ctx(c), /potato\.js" rule add/);

  const blocked = stop(p);
  assert.equal(blocked.json.decision, 'block');
  assert.match(blocked.json.reason, new RegExp(id));

  assert.notEqual(cli(p, ['ledger', 'resolve', id, '--layer', 'prose', '--lesson', 'no timers', '--ref', 'README.md']).code, 0, 'prose needs --why-not');
  assert.notEqual(cli(p, ['ledger', 'resolve', id, '--layer', 'static', '--lesson', 'no timers', '--ref', 'rule:nope']).code, 0, 'ref must exist');
  const add = cli(p, ['rule', 'add', '--id', 'no-timer', '--pattern', 'setTimeout\\(', '--message', 'Await the event instead of guessing with a timer.', '--bad', 'setTimeout(f, 0)', '--good', 'await ready']);
  assert.equal(add.code, 0, add.err);
  const ok = cli(p, ['ledger', 'resolve', id, '--layer', 'static', '--lesson', 'no timers for ordering', '--ref', 'rule:no-timer']);
  assert.equal(ok.code, 0, ok.err);

  const files = fs.readdirSync(path.join(p.dir, '.potato/ledger'));
  assert.equal(files.length, 1);
  const entry = JSON.parse(fs.readFileSync(path.join(p.dir, '.potato/ledger', files[0]), 'utf8'));
  assert.equal(entry.layer, 'static');
  assert.equal(entry.ref, 'rule:no-timer');
  const done = stop(p);
  assert.ok(!done.json || !done.json.decision, 'resolved: free to finish');
});

test('ratchet: a ledger entry that quotes a suppression marker does not trip the gate', () => {
  const p = project();
  start(p);
  say(p, 'hello');
  const id = ctx(say(p, "no, don't add // @ts-ignore above functions, fix the type")).match(/c-[0-9a-f]{6}/)[0];
  const r = cli(p, ['ledger', 'resolve', id, '--layer', 'human', '--lesson', 'fix types, never silence them', '--why-not', 'already enforced by the guard']);
  assert.equal(r.code, 0, r.err);
  write(p.dir, { 'data/fixture.json': '{"note": "eslint-disable"}\n' });
  const done = stop(p);
  assert.ok(!done.json || !done.json.decision, JSON.stringify(done.json));
});

test('ratchet: a false positive costs one dismiss', () => {
  const p = project();
  start(p);
  say(p, 'hello');
  const id = ctx(say(p, 'never mind the above, always use tabs here')).match(/c-[0-9a-f]{6}/)[0];
  assert.equal(cli(p, ['ledger', 'dismiss', id]).code, 0);
  assert.equal(stop(p).json, null);
});

test('modes: /potato switches and reports; off silences every hook', () => {
  const p = project({ 'src/a.ts': 'a\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  start(p);
  assert.match(ctx(say(p, '/potato')), /POTATO MODE ACTIVE: gate/);
  assert.match(ctx(say(p, '/potato off')), /POTATO MODE OFF/);
  write(p.dir, { 'src/a.ts': '// @ts-ignore\nb\n' });
  assert.equal(pre(p, 'Write', { file_path: path.join(p.dir, 'src/a.ts'), content: '// @ts-ignore\n' }).json, null);
  assert.equal(stop(p).json, null);
  assert.match(ctx(say(p, '/potato gate')), /POTATO MODE: gate/);
  assert.equal(stop(p).json.decision, 'block');
});

test('review: a large green change is sent to the independent reviewer once', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }], review: { suggestAtLines: 10 } });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);
  write(p.dir, { 'big.js': Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n' });
  const r = stop(p);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /potato:reviewer/);
  assert.equal(stop(p).json, null, 'asked once, tree unchanged');
});

test('subagents: writers get the short loop, read-only ones only the compact report shape, the reviewer keeps its own', () => {
  const p = project();
  start(p);
  const sub = (agent_type) => hook(p, 'potato-subagent.js', { hook_event_name: 'SubagentStart', agent_type });
  assert.match(ctx(sub('general-purpose')), /POTATO MODE: gate/);
  assert.match(ctx(sub('general-purpose')), /Report back compactly/);
  assert.match(ctx(sub('Explore')), /^Report back compactly/);
  assert.doesNotMatch(ctx(sub('Explore')), /POTATO MODE/);
  assert.equal(sub('potato:reviewer').json, null);
});

test('a hook fed garbage exits 0 and stays out of the way', () => {
  const p = project();
  for (const s of ['potato-activate.js', 'potato-prompt.js', 'potato-guard.js', 'potato-sense.js', 'potato-gate.js', 'potato-end.js', 'potato-subagent.js']) {
    const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'hooks', s)], {
      cwd: p.dir,
      input: 'not json',
      encoding: 'utf8',
      env: { ...process.env, POTATO_STATE_DIR: p.state },
    });
    assert.equal(r.status, 0, `${s}: ${r.stderr}`);
  }
});

test('tdd gate: a logic change with no test change blocks; a test, or a "no test" debt entry, passes it', () => {
  const cfg = { checks: [{ name: 'unit', kind: 'test', run: PASS }] };
  const p = project({ 'src/a.js': 'exports.a = 1;\n', '.potato/config.json': JSON.stringify(cfg) });
  start(p);
  write(p.dir, { 'README.md': 'docs only\n' });
  assert.notEqual((stop(p).json || {}).decision, 'block', 'prose needs no test');
  write(p.dir, { 'src/a.js': 'exports.a = 2;\n' });
  const red = stop(p);
  assert.equal(red.json.decision, 'block');
  assert.match(red.json.reason, /✗ tdd[\s\S]*src\/a\.js[\s\S]*potato\.js" debt add --what "no test: /);
  assert.equal(cli(p, ['debt', 'add', '--what', 'no test: a constant changed, nothing branches on it', '--upgrade', 'when a.js gains logic']).code, 0);
  assert.notEqual((stop(p).json || {}).decision, 'block', 'the exception is on the record');
  write(p.dir, { 'src/a.js': 'exports.a = 3;\n' });
  assert.notEqual((stop(p).json || {}).decision, 'block', 'and covers later changes to the same file');
  write(p.dir, { 'src/b.js': 'exports.b = 1;\n' });
  assert.equal(stop(p).json.decision, 'block', 'but no other file');
  write(p.dir, { 'src/b.test.js': "require('node:assert').equal(require('./b').b, 1);\n" });
  assert.notEqual((stop(p).json || {}).decision, 'block');

  const off = project({ 'src/a.js': 'exports.a = 1;\n', '.potato/config.json': JSON.stringify({ ...cfg, tdd: { enabled: false } }) });
  start(off);
  write(off.dir, { 'src/a.js': 'exports.a = 2;\n' });
  assert.notEqual((stop(off).json || {}).decision, 'block');
});

test('tdd.confirm: off by default, the agent states its seams and goes on; on, it waits for a yes; the gate refuses in both and claims no agreement nobody gave', () => {
  const run = (tdd) => {
    const p = project({ 'src/a.js': 'exports.a = 1;\n', '.potato/config.json': JSON.stringify({ tdd, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
    const prompt = ctx(start(p)).match(/Test-first:.*/)[0];
    write(p.dir, { 'src/a.js': 'exports.a = 2;\n' });
    const gate = stop(p).json;
    assert.equal(gate.decision, 'block');
    assert.match(gate.reason, /✗ tdd\nlogic changed with no test changed: src\/a\.js/);
    return { prompt, gate };
  };
  // "false" as a string is not a yes to waiting: the default stands and the human is told.
  for (const tdd of [undefined, {}, { confirm: false }, { confirm: 'false' }]) {
    const { prompt, gate } = run(tdd);
    assert.match(prompt, /naming the seams.*without waiting for an answer.*one failing test/);
    assert.doesNotMatch(prompt, /human|agreed/);
    assert.match(gate.reason, /at a seam you named/);
    assert.doesNotMatch(gate.reason, /agreed/);
    if (tdd && tdd.confirm) assert.match(gate.systemMessage, /"tdd\.confirm" is not true or false/);
    else assert.equal(gate.systemMessage, undefined);
  }
  const { prompt, gate } = run({ confirm: true });
  assert.match(prompt, /naming the seams.*getting the human's yes/);
  assert.doesNotMatch(prompt, /without waiting/);
  assert.match(gate.reason, /at a seam the human agreed/);
});

test('an ordinary prompt adds nothing; turning potato on from off states test-first', () => {
  const p = project();
  start(p);
  assert.equal(say(p, 'add a retry to the fetcher').json, null);
  const fix = ctx(say(p, 'No, do not use var here, use const instead'));
  assert.match(fix, /reads as a correction/);
  assert.doesNotMatch(fix, /seams/);
  say(p, '/potato off');
  assert.equal(say(p, 'add a retry to the fetcher').json, null);
  assert.match(ctx(say(p, '/potato gate')), /Test-first: the gate refuses/);
  const off = project({ '.potato/config.json': JSON.stringify({ tdd: { enabled: false } }) });
  start(off);
  assert.equal(say(off, 'add a retry to the fetcher').json, null);
});
