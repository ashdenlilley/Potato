'use strict';
// The cost settings. skipNonCode and scope=changed are on by default, preexisting=report and promote=later
// are opt-in; these tests pin what each changes and what it must not.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const detect = require('../hooks/lib/detect');
const rt = require('../hooks/lib/runtime');
const scope = require('../hooks/lib/scope');
const { signature } = require('../hooks/lib/failures');
const { project, write, hook, cli, start, config, sh, PASS, FAIL } = require('./helpers');

const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop' });
const say = (p, prompt) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt });
const ctx = (r) => (r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.additionalContext) || '';
const commitAll = (p) => {
  sh(p.dir, 'git', ['add', '-A']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'setup', '--allow-empty']);
};

// A check whose failures are the files in bad/, one named failure each.
const CHK = "const fs = require('fs'); const f = fs.existsSync('bad') ? fs.readdirSync('bad') : []; fs.mkdirSync('.cache', { recursive: true }); fs.writeFileSync('.cache/run', String(Date.now())); for (const n of f) console.log('not ok 1 - ' + n); process.exit(f.length ? 1 : 0);";

function baselineDone(p) {
  const file = path.join(p.state, 'sessions', `${p.sid}.baseline.json`);
  // As long as the gate itself waits for the background run (baselineRun.wait in potato-gate.js): on a loaded
  // machine a detached process can take well over 15s to start and finish, which is slow, not broken.
  const until = Date.now() + 90000;
  for (;;) {
    const b = rt.readJson(file, null);
    if (b && b.done) return b;
    if (Date.now() > until) throw new Error('baseline run did not finish');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
}

test('failure signatures name the failing tests and lint findings, without line numbers or timings', () => {
  assert.deepEqual(signature('FAILED tests/test_a.py::test_x - assert 1 == 2\n1 failed in 0.02s'), ['test tests/test_a.py::test_x']);
  assert.deepEqual(signature('not ok 3 - adds\n  duration_ms: 1.2'), ['test adds']);
  assert.deepEqual(signature('src/a.py:10:5: F401 `os` imported but unused'), signature('src/a.py:42:5: F401 `os` imported but unused'));
  assert.deepEqual(signature('src/a.ts(12,5): error TS2322: Type string'), ['src/a.ts TS2322 Type string']);
  assert.notDeepEqual(signature('some unknown failure A'), signature('a different unknown failure'));
});

test('preexisting=report: what was red before the session is reported, what the session breaks still blocks', () => {
  const p = project({ 'chk.js': CHK, 'bad/legacy.case': '', 'src/a.js': '1\n' });
  config(p, { gate: { preexisting: 'report' }, checks: [{ name: 'unit', kind: 'test', run: 'node chk.js' }] });
  commitAll(p);
  const text = ctx(start(p));
  assert.match(text, /failure this session introduced/);
  const b = baselineDone(p);
  assert.equal(b.checks.unit.ok, false);
  assert.deepEqual(b.checks.unit.sig, ['test legacy.case']);

  assert.equal(stop(p).json, null, 'nothing changed (the cache file the check wrote does not count)');

  write(p.dir, { 'src/a.js': '2\n' });
  const reported = stop(p);
  assert.equal(reported.json.decision, undefined, JSON.stringify(reported.json));
  assert.match(reported.json.systemMessage, /○ unit \(already red\)/);
  assert.match(reported.json.systemMessage, /unit was already failing when this session started/);
  assert.match(cli(p, ['debt', 'list']).out, /Already failing before the session, not fixed: unit/);

  write(p.dir, { 'bad/mine.case': '' });
  const blocked = stop(p);
  assert.equal(blocked.json.decision, 'block');
  assert.match(blocked.json.reason, /New since this session started[\s\S]*test mine\.case/);
  assert.doesNotMatch(blocked.json.reason.split('\n\n')[2] || '', /test legacy\.case\n {2}test mine/);

  fs.rmSync(path.join(p.dir, 'bad/mine.case'));
  assert.equal(stop(p).json.decision, undefined);
});

test('preexisting=report with no baseline to compare against falls back to blocking', () => {
  const p = project({ 'chk.js': CHK, 'bad/legacy.case': '' });
  config(p, { gate: { preexisting: 'report' }, checks: [{ name: 'unit', kind: 'test', run: 'node chk.js' }] });
  commitAll(p);
  start(p);
  baselineDone(p);
  fs.rmSync(path.join(p.state, 'sessions', `${p.sid}.baseline.json`));
  write(p.dir, { 'x.js': '1\n' });
  assert.equal(stop(p).json.decision, 'block');
});

test('a baseline run that overlaps the agent\'s edits is not trusted', () => {
  const p = project({ 'chk.js': CHK, 'bad/legacy.case': '' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: 'node chk.js' }] });
  commitAll(p);
  const saved = process.env.POTATO_STATE_DIR;
  process.env.POTATO_STATE_DIR = p.state;
  try {
    rt.recordTouched(p.dir, p.sid, 'src/a.js');
    const b = require('../hooks/lib/baseline').runBaseline(p.dir, p.sid);
    assert.equal(b.clean, false);
    assert.equal(b.checks.unit.tainted, true);
  } finally {
    if (saved === undefined) delete process.env.POTATO_STATE_DIR;
    else process.env.POTATO_STATE_DIR = saved;
  }
});

test('skipNonCode: a docs-only change does not re-run the checks; a code change still does', () => {
  const p = project({ 'src/a.js': '1\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  commitAll(p);
  start(p);
  write(p.dir, { 'README.md': 'fixture, corrected\n', 'docs/guide.md': '# guide\n' });
  const docs = stop(p);
  assert.equal(docs.json.decision, undefined);
  assert.match(docs.json.systemMessage, /only non-code files changed, so no checks were run/);
  write(p.dir, { 'src/a.js': '2\n' });
  assert.equal(stop(p).json.decision, 'block');
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  assert.match(stop(p).json.systemMessage, /✓ unit/);
  write(p.dir, { 'README.md': 'again\n' });
  assert.match(stop(p).json.systemMessage, /only non-code files changed since the checks last passed, so they were not run again/);

  const dflt = project();
  config(dflt, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  commitAll(dflt);
  start(dflt);
  write(dflt.dir, { 'README.md': 'changed\n' });
  assert.equal(stop(dflt).json.decision, undefined, 'on by default');

  const off = project();
  config(off, { gate: { skipNonCode: false }, checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  commitAll(off);
  start(off);
  write(off.dir, { 'README.md': 'changed\n' });
  assert.equal(stop(off).json.decision, 'block', 'can be switched off');
});

// full.js fails while fail.flag exists; ok.js (the scoped form) always passes.
const FULL = "process.exit(require('fs').existsSync('fail.flag') ? 1 : 0);";

test('scope=changed: the first gate runs in full; once the suite has been green, retries are scoped', () => {
  const p = project({ 'full.js': FULL, 'ok.js': 'process.exit(0);', 'src/cart.js': '1\n', 'src/orphan.js': '1\n', 'tests/cart.test.js': '' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: 'node full.js', scoped: 'node ok.js {tests}', scopedExts: ['.js'] }] });
  commitAll(p);
  start(p);
  write(p.dir, { 'src/cart.js': '2\n' });
  const first = stop(p);
  assert.equal(first.json.decision, undefined, JSON.stringify(first.json));
  assert.match(first.json.systemMessage, /✓ unit \(/, 'the first gate is the full command');
  assert.doesNotMatch(first.json.systemMessage, /scoped/);

  write(p.dir, { 'fail.flag': '', 'src/cart.js': '3\n' });
  const scoped = stop(p);
  assert.equal(scoped.json.decision, undefined, 'the full command would fail now; the scoped one runs instead');
  assert.match(scoped.json.systemMessage, /✓ unit \(scoped\)/);

  write(p.dir, { 'src/orphan.js': '2\n' });
  const full = stop(p);
  assert.equal(full.json.decision, 'block', 'a changed file with no test of its own: only the full run is safe');
  assert.doesNotMatch(full.json.reason, /scoped/);
});

test('scope=changed: a suite that is red on the first gate stays on the full command until it is green', () => {
  const p = project({ 'full.js': FULL, 'ok.js': 'process.exit(0);', 'fail.flag': '', 'src/cart.js': '1\n', 'tests/cart.test.js': '' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: 'node full.js', scoped: 'node ok.js {tests}', scopedExts: ['.js'] }] });
  commitAll(p);
  start(p);
  write(p.dir, { 'src/cart.js': '2\n' });
  assert.equal(stop(p).json.decision, 'block', 'the already-red suite is caught');
  write(p.dir, { 'src/cart.js': '3\n' });
  const again = stop(p);
  assert.equal(again.json.decision, 'block', 'touching the file again does not slip past through the scoped form');
  assert.doesNotMatch(again.json.reason, /scoped/);
  fs.rmSync(path.join(p.dir, 'fail.flag'));
  assert.equal(stop(p).json.decision, undefined);

  const whole = project({ 'full.js': FULL, 'ok.js': 'process.exit(0);', 'src/cart.js': '1\n', 'tests/cart.test.js': '' });
  config(whole, { gate: { scope: 'full' }, checks: [{ name: 'unit', kind: 'test', run: 'node full.js', scoped: 'node ok.js {tests}', scopedExts: ['.js'] }] });
  commitAll(whole);
  start(whole);
  write(whole.dir, { 'src/cart.js': '2\n' });
  stop(whole);
  write(whole.dir, { 'fail.flag': '', 'src/cart.js': '3\n' });
  assert.equal(stop(whole).json.decision, 'block', 'scope "full" never scopes');
});

test('scoped commands: placeholders, and the forms detection offers', () => {
  const p = project({ 'pkg/a.go': '', 'pkg/sub/b.go': '', 'src/x.py': '', 'tests/test_x.py': '' });
  const globs = rt.loadConfig(p.dir).guard.tests;
  assert.deepEqual(scope.plan(p.dir, { scoped: 'go test {dirs}', scopedExts: ['.go'] }, ['pkg/a.go', 'pkg/sub/b.go'], globs), { run: 'go test ./pkg ./pkg/sub' });
  assert.deepEqual(scope.plan(p.dir, { scoped: 'pytest -q {tests}', scopedExts: ['.py'] }, ['src/x.py'], globs), { run: 'pytest -q tests/test_x.py' });
  assert.deepEqual(scope.plan(p.dir, { scoped: 'ruff check {files}', scopedExts: ['.py'] }, ['pkg/a.go'], globs), { skip: true });
  write(p.dir, { 'tests/__pycache__/test_x.cpython-313.pyc': 'x' });
  assert.deepEqual(
    scope.plan(p.dir, { scoped: 'pytest -q {tests}', scopedExts: ['.py'] }, ['src/x.py', 'tests/__pycache__/test_x.cpython-313.pyc'], globs),
    { run: 'pytest -q tests/test_x.py' },
    'a compiled cache file is not a related test'
  );
  assert.deepEqual(require('../hooks/lib/git').status(p.dir).map((s) => s.path), [], 'tool caches are not changes');
  assert.equal(scope.plan(p.dir, { run: 'make test' }, ['src/x.py'], globs), null);

  const js = project({ 'package.json': JSON.stringify({ scripts: { test: 'vitest run' } }) });
  assert.match(detect.resolve(js.dir, rt.loadConfig(js.dir)).checks.find((c) => c.kind === 'test').scoped, /vitest related/);
  const nodeTest = project({ 'package.json': JSON.stringify({ scripts: { test: 'node --test' } }) });
  assert.equal(detect.resolve(nodeTest.dir, rt.loadConfig(nodeTest.dir)).checks.find((c) => c.kind === 'test').scoped, 'node --test {tests}');
});

test('promote=later: a correction goes to the committed backlog and does not hold the turn', () => {
  const p = project({ 'src/a.js': '1\n' });
  config(p, { ratchet: { promote: 'later' } });
  commitAll(p);
  assert.match(ctx(start(p)), /becomes a check in a later run/);
  say(p, 'hello');
  const c = say(p, "no, don't use var anywhere in this codebase");
  const id = ctx(c).match(/c-[0-9a-f]{6}/)[0];
  assert.match(ctx(c), /do not promote it in this session/);
  assert.ok(fs.existsSync(path.join(p.dir, '.potato/backlog', `${id}.json`)));
  const done = stop(p);
  assert.ok(!done.json || !done.json.decision, 'a deferred correction does not block');
  assert.match(cli(p, ['ledger', 'open']).out, new RegExp(`${id}.*backlog`));
  assert.match(ctx(start({ ...p, sid: 's2' })), /Backlog: 1 correction/);

  cli(p, ['rule', 'add', '--id', 'no-var', '--pattern', '\\bvar\\s', '--message', 'Use const or let; var is function-scoped and hoisted.', '--bad', 'var x = 1']);
  const r = cli(p, ['ledger', 'resolve', id, '--layer', 'static', '--ref', 'rule:no-var', '--lesson', 'no var']);
  assert.equal(r.code, 0, r.err);
  assert.ok(!fs.existsSync(path.join(p.dir, '.potato/backlog', `${id}.json`)));
});

test('config: settings that cannot be used fall back to the defaults for that part only, are named, and never throw', () => {
  const load = (text) => {
    const p = project({ '.potato/config.json': text });
    return rt.loadConfig(p.dir);
  };
  for (const [text, why] of [
    ['null', /is not a JSON object/],
    ['[]', /is not a JSON object/],
    ['"x"', /is not a JSON object/],
    ['{"mode":"strict",}', /is not valid JSON/],
    ['{"gate":"x"}', /"gate" is not an object/],
    ['{"mode":"strcit"}', /"mode" "strcit" is not one of off, advise, gate, strict/],
    ['{"checks":"npm test"}', /"checks" is not a list of checks/],
  ]) {
    const cfg = load(text);
    assert.match(cfg.error, /^\.potato\/config\.json: /, text);
    assert.match(cfg.error, why, text);
    assert.equal(cfg.mode, 'gate', text);
    assert.equal(cfg.gate.maxAttempts, 5, text);
  }
  const partial = load('{"mode":"strict","gate":"x","loop":{"maxCost":3}}');
  assert.equal(partial.mode, 'strict', 'the parts that can be used still apply');
  assert.equal(partial.loop.maxCost, 3);
  assert.match(partial.error, /"gate" is not an object/);

  const one = load(JSON.stringify({ extraChecks: { name: 'e2e', kind: 'verify', run: 'echo hi' } }));
  assert.equal(one.error, null, 'one check object on its own has always worked as a list of one');
  assert.deepEqual(one.extraChecks.map((c) => c.name), ['e2e']);
  assert.equal(load(String.fromCharCode(0xfeff) + '{"mode":"strict"}').mode, 'strict', 'a byte-order mark is not part of the JSON');

  // One object on its own under "checks" is a typo, not a pin: the project's own checks are detected instead.
  const p1 = project({ 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node -e ""' } }), '.potato/config.json': JSON.stringify({ checks: { name: 'unit', kind: 'test', run: 'x' } }) });
  const c1 = rt.loadConfig(p1.dir);
  assert.match(c1.error, /"checks" is not a list of checks/);
  assert.equal(detect.resolve(p1.dir, c1).pinned, false);
  assert.match(load('{"checks":["npm test"]}').error, /"checks" entry 1 has no "run" command/);
  assert.deepEqual(load('{"onEdit":[{"name":"x"}]}').onEdit, [], 'an entry with nothing to run is dropped');

  const files = load('{"prose":{"files":null}}');
  assert.match(files.error, /"prose\.files" is not a list/);
  assert.ok(Array.isArray(files.prose.files));
  const guard = load('{"guard":{"protected":"secrets/**"}}');
  assert.equal(guard.error, null, 'one glob is a list of one');
  assert.ok(guard.guard.protected.includes('secrets/**'));

  const dir = project();
  fs.mkdirSync(path.join(dir.dir, '.potato/config.json'), { recursive: true });
  assert.match(rt.loadConfig(dir.dir).error, /cannot be read \(EISDIR\)/);
  assert.equal(rt.loadConfig(project().dir).error, null, 'no config file is the defaults, not an error');
});

test('config: the gate tells the human once when the settings cannot be used, and null no longer crashes the hooks', () => {
  const strict = JSON.stringify({ mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  const p = project({ 'src/a.js': 'a\n', '.potato/config.json': strict.replace(/}$/, ',}') });
  start(p);
  write(p.dir, { 'src/a.js': 'b\n' });
  const first = stop(p);
  assert.match(first.json.systemMessage, /potato: \.potato\/config\.json: is not valid JSON .*Until it is fixed, potato uses its defaults for those settings\./);
  write(p.dir, { 'src/a.js': 'c\n' });
  assert.doesNotMatch(JSON.stringify(stop(p).json), /config\.json/, 'said once per session');

  const n = project({ 'src/a.js': 'a\n', '.potato/config.json': 'null' });
  const s = start(n);
  assert.doesNotMatch(s.stderr, /TypeError/);
  write(n.dir, { 'src/a.js': 'b\n' });
  const r = stop(n);
  assert.doesNotMatch(r.stderr, /TypeError/);
  assert.doesNotMatch(r.json.systemMessage, /crashed/);
  assert.match(r.json.systemMessage, /config\.json: is not a JSON object/);

  // A list field the hooks read on every edit no longer crashes them.
  const f = project({ 'README.md': 'a\n', '.potato/config.json': '{"prose":{"files":null}}' });
  start(f);
  write(f.dir, { 'README.md': 'b\n' });
  const sensed = hook(f, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(f.dir, 'README.md') } });
  assert.equal(sensed.code, 0);
  assert.doesNotMatch(sensed.stderr + JSON.stringify(sensed.json), /TypeError|crashed/);

  // Both broken files are named together, and a mode set in the environment is said to come from there.
  const both = project({ 'src/a.js': 'a\n', '.potato/config.json': '{"mode":"strict",}', '.potato/rules.json': '[{"id":"x"}]' });
  const envMode = { POTATO_MODE: 'advise' };
  start(both, envMode);
  write(both.dir, { 'src/a.js': 'b\n' });
  const msg = hook(both, 'potato-gate.js', { hook_event_name: 'Stop' }, envMode).json.systemMessage;
  assert.match(msg, /config\.json: is not valid JSON[\s\S]*\(the mode comes from POTATO_MODE, not the file\)\./);
  assert.match(msg, /rules\.json[\s\S]*Those rules are not being checked here/);
});

test('config: doctor says the checks ran on defaults and does not call that green', () => {
  const p = project({
    'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node -e "process.exit(0)"' } }),
    '.potato/config.json': '{"mode":"strict",}',
  });
  const r = cli(p, ['doctor']);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /^potato: \.potato\/config\.json: is not valid JSON/);
  assert.match(r.err, /ran green on potato's defaults, not on the project's settings/);
  assert.doesNotMatch(r.out, /All green/);
});

test('preexisting=report: a leftover file the baseline run rewrites is not taken for the agent\'s work', () => {
  const p = project({ 'chk.js': "require('fs').writeFileSync('out.js', `let t = ${Date.now()};\\n`);\n", 'src/a.js': '1\n' });
  config(p, { tdd: { enabled: true }, gate: { preexisting: 'report' }, checks: [{ name: 'unit', kind: 'test', run: 'node chk.js' }] });
  commitAll(p);
  write(p.dir, { 'out.js': 'let t = 0;\n' });
  start(p);
  baselineDone(p);
  // Each gate runs the check, so by the second one it has written the file again.
  for (const text of ['2\n', '3\n']) {
    write(p.dir, { 'src/a.js': text });
    assert.match(stop(p).json.reason, /no test changed: src\/a\.js\n/);
  }
});
