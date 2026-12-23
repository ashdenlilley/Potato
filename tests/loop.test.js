'use strict';
// The loop end to end: the real prompt and Stop hooks on a real repository, and the driver with a stand-in claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { ROOT, project, write, hook, cli, start, config, sh, FAIL, BEATS, assertBeatsStop } = require('./helpers');

// Commits are made by the hook, so they need an identity on any machine.
const GIT = {
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'commit.gpgsign',
  GIT_CONFIG_VALUE_0: 'false',
};

// The four phases every loop has are tested with the seams phase off; the last test turns it on.
function setup(cfg) {
  const p = project();
  config(p, { tdd: { enabled: false }, ...cfg });
  sh(p.dir, 'git', ['add', '-A']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'config']);
  p.transcript = path.join(p.state, 'transcript.jsonl');
  fs.writeFileSync(p.transcript, '');
  return p;
}
const say = (p, prompt) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt, transcript_path: p.transcript }, GIT);
const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop', stop_hook_active: false, transcript_path: p.transcript }, GIT);
const note = (p, cycle, n, phase, text) => write(p.dir, { [`.potato/loop/${String(cycle).padStart(3, '0')}/${n}-${phase}.md`]: text });
const subagent = (p, name) => fs.appendFileSync(p.transcript, JSON.stringify({ type: 'tool_use', name: 'Agent', input: { subagent_type: name } }) + '\n');
const state = (p) => JSON.parse(fs.readFileSync(path.join(p.state, 'loop.json'), 'utf8'));
const log = (p) => sh(p.dir, 'git', ['log', '--format=%s']);
// Every phase done as asked; returns the last Stop.
function cycle(p, n, challenge) {
  note(p, n, 1, 'research', `# Idea ${n}\n`);
  stop(p);
  note(p, n, 2, 'challenge', challenge || 'holds\n');
  subagent(p, 'adversary');
  const after = stop(p);
  if (challenge) return after;
  note(p, n, 3, 'build', 'ok\n');
  stop(p);
  note(p, n, 4, 'audit', 'ok\n');
  subagent(p, 'reviewer');
  return stop(p);
}

test('loop fragile: each phase needs its note and its subagent, then the cycle is committed and the next begins', () => {
  const p = setup();
  const started = say(p, '/potato loop-fragile make the README friendlier');
  assert.match(started.json.hookSpecificOutput.additionalContext, /cycle 1, phase 1 of 4: research[\s\S]*Goal: make the README friendlier/);
  assert.match(sh(p.dir, 'git', ['branch', '--show-current']), /^potato\/loop-/);

  assert.match(stop(p).json.reason, /research phase is not done: \.potato\/loop\/001\/1-research\.md is missing/);
  note(p, 1, 1, 'research', '# Greet the reader\nREADME.md:1 says only "fixture".\n');
  assert.match(stop(p).json.reason, /phase 2 of 4: challenge[\s\S]*potato:adversary/);

  note(p, 1, 2, 'challenge', 'It holds.\n');
  assert.match(stop(p).json.reason, /potato:adversary subagent has not run in this phase/);
  subagent(p, 'potato:adversary');
  subagent(p, 'potato:reviewer'); // run in the wrong phase, so it must not count for the audit
  assert.match(stop(p).json.reason, /phase 3 of 4: build/);

  write(p.dir, { 'README.md': 'fixture, hello\n' });
  note(p, 1, 3, 'build', 'Changed README.md.\n');
  const audit = stop(p).json.reason;
  assert.match(audit, /phase 4 of 4: audit[\s\S]*potato:reviewer/);
  assert.doesNotMatch(audit, /Close with the report/, 'the loop replaces the end-of-task report');

  note(p, 1, 4, 'audit', 'No blockers.\n');
  assert.match(stop(p).json.reason, /potato:reviewer subagent has not run in this phase/);
  subagent(p, 'potato:reviewer');
  assert.match(stop(p).json.reason, /cycle 2, phase 1 of 4: research[\s\S]*Read the notes of earlier cycles in \.potato\/loop\//);
  assert.match(log(p), /^potato loop cycle 1: Greet the reader\n/);
  assert.equal(sh(p.dir, 'git', ['status', '--porcelain', '-uall']), '');
  assert.equal(state(p).cycle, 2);
});

test('loop fragile: research that finds nothing worth doing ends the loop and lets the agent stop', () => {
  const p = setup();
  say(p, '/potato loop-fragile');
  note(p, 1, 1, 'research', 'NOTHING WORTH DOING\nThe repository is a fixture.\n');
  const r = stop(p);
  assert.notEqual(r.json && r.json.decision, 'block');
  assert.match(r.json.systemMessage, /potato loop ended in cycle 1: research found nothing worth doing/);
  assert.match(say(p, '/potato loop').json.reason, /not running.*nothing worth doing/);
});

test('loop fragile: nothing survives the challenge, so the next cycle researches again', () => {
  const p = setup();
  say(p, '/potato loop-fragile');
  note(p, 1, 1, 'research', '# Idea\n');
  stop(p);
  note(p, 1, 2, 'challenge', 'NOTHING SURVIVES\nrefuted\n');
  subagent(p, 'adversary');
  assert.match(stop(p).json.reason, /cycle 2, phase 1 of 4: research/);
  assert.match(log(p), /cycle 1 \(nothing survived the challenge\)/);
});

test('loop off ends it at once; it only ever drove its own session', () => {
  const p = setup();
  say(p, '/potato loop-fragile');
  assert.notEqual((hook(p, 'potato-gate.js', { hook_event_name: 'Stop', session_id: 'other' }).json || {}).decision, 'block', 'another session is not held');
  assert.match(say(p, '/potato loop-fragile again').json.reason, /not started: a fragile loop is already running/);
  assert.match(say(p, '/potato loop off').json.reason, /potato loop stopped in cycle 1 \(research\)/);
  assert.notEqual((stop(p).json || {}).decision, 'block');
});

test('loop fragile: a phase left undone after three reminders ends the loop instead of hammering forever', () => {
  const p = setup();
  say(p, '/potato loop-fragile');
  for (let i = 0; i < 3; i++) assert.equal(stop(p).json.decision, 'block');
  const r = stop(p);
  assert.notEqual(r.json.decision, 'block');
  assert.match(r.json.systemMessage, /research phase was still not done after 3 reminders/);
});

test('loop: maxCycles ends it after the cycle is committed', () => {
  const p = setup({ loop: { maxCycles: 1 } });
  say(p, '/potato loop-fragile');
  const r = cycle(p, 1);
  assert.notEqual(r.json.decision, 'block');
  assert.match(r.json.systemMessage, /reached loop\.maxCycles \(1\)/);
  assert.match(log(p), /^potato loop cycle 1: Idea 1\n/);
});

test('loop: it will not start on a dirty tree, whose changes the first cycle would commit as its own', () => {
  const p = setup();
  const branch = () => sh(p.dir, 'git', ['branch', '--show-current']);
  const before = branch();
  write(p.dir, { '.env': 'SECRET=1\n' });
  assert.match(say(p, '/potato loop-fragile').json.reason, /not started: commit or stash your changes first.*\.env/);
  assert.equal(branch(), before, 'no loop branch was made');
});

const edit = (p, rel) => {
  write(p.dir, { [rel]: `${Date.now()}\n` });
  hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(p.dir, rel) } });
};

test('loop: a gate released red is committed as it was, the next cycle is told to fix it, and too many in a row end the loop', () => {
  const p = setup({ checks: [{ name: 'test', kind: 'test', run: FAIL }], gate: { maxAttempts: 1 } });
  say(p, '/potato loop-fragile');
  edit(p, 'a.js');
  assert.match(stop(p).json.reason, /potato gate: RED/, 'red holds the phase like any session');
  const next = stop(p);
  assert.match(next.json.reason, /cycle 2, phase 1 of 4: research[\s\S]*released red in the last cycle[\s\S]*green comes before anything else/);
  assert.match(log(p), /^potato loop cycle 1 \(gate red\)/);
  edit(p, 'b.js');
  stop(p);
  const r = stop(p);
  assert.notEqual(r.json.decision, 'block');
  assert.match(r.json.systemMessage, /gate was red at the end of 2 cycle\(s\) in a row/);
});

test('loop in advise mode: red never blocks, but a cycle that ends red is marked and counted as red', () => {
  const p = setup({ mode: 'advise', checks: [{ name: 'test', kind: 'test', run: FAIL }] });
  say(p, '/potato loop-fragile');
  edit(p, 'a.js');
  const r = cycle(p, 1);
  assert.match(r.json.reason, /cycle 2, phase 1 of 4[\s\S]*advise mode/);
  assert.match(log(p), /^potato loop cycle 1 \(gate red\): Idea 1/);
});

test('loop: research is pointed at what earlier challenges refuted, and three empty cycles in a row end the loop', () => {
  const p = setup();
  say(p, '/potato loop-fragile');
  assert.match(cycle(p, 1, 'NOTHING SURVIVES\n').json.reason, /cycle 2[\s\S]*Do not propose a refuted idea again/);
  cycle(p, 2, 'NOTHING SURVIVES\n');
  const r = cycle(p, 3, 'NOTHING SURVIVES\n');
  assert.notEqual(r.json.decision, 'block');
  assert.match(r.json.systemMessage, /nothing survived the challenge in 3 cycles in a row/);
});

test('loop: a fragile loop ends with its session, an indestructible one does not; potato loop stop ends either', () => {
  const p = setup();
  say(p, '/potato loop-fragile');
  hook(p, 'potato-end.js', { hook_event_name: 'SessionEnd', reason: 'clear' });
  assert.match(state(p).ended.reason, /its session ended \(clear\)/);

  fs.writeFileSync(path.join(p.state, 'loop.json'), JSON.stringify({ id: 'x', kind: 'indestructible', active: true, cycle: 3, phase: 'build', branch: 'b' }));
  hook(p, 'potato-end.js', { hook_event_name: 'SessionEnd', reason: 'other' });
  assert.equal(state(p).active, true);
  assert.match(cli(p, ['loop', 'stop']).out, /potato loop stopped in cycle 3 \(build\)/);
  assert.equal(state(p).active, false);
});

test('loop: the in-a-row counts are of one kind of cycle; a green, red or empty cycle resets the other two', () => {
  const red = `node -e "process.exit(require('fs').existsSync('red.flag') ? 1 : 0)"`;
  const p = setup({ mode: 'advise', checks: [{ name: 'test', kind: 'test', run: red }] });
  say(p, '/potato loop-fragile');
  cycle(p, 1, 'NOTHING SURVIVES\n');
  cycle(p, 2, 'NOTHING SURVIVES\n');
  edit(p, 'red.flag');
  assert.match(cycle(p, 3).json.reason, /cycle 4[\s\S]*red \(advise mode\)/);
  assert.equal(state(p).emptyCycles, 0, 'a red cycle ends the run of empty ones');

  fs.rmSync(path.join(p.dir, 'red.flag'));
  assert.match(cycle(p, 4, 'NOTHING SURVIVES\n').json.reason, /cycle 5, phase 1/, 'two empty cycles, not three in a row');
  let s = state(p);
  assert.deepEqual([s.emptyCycles, s.redCycles, s.carry], [1, 0, undefined], 'a green empty cycle ends the run of red ones and drops the red carry');

  edit(p, 'red.flag');
  assert.equal(cycle(p, 5).json.decision, 'block', 'one red cycle, not two in a row');
  s = state(p);
  assert.deepEqual([s.active, s.redCycles, s.emptyCycles], [true, 1, 0]);
});

test('loop: cache directories are neither a dirty tree nor committed', () => {
  const p = setup({ loop: { maxCycles: 1 } });
  write(p.dir, { '__pycache__/m.pyc': 'x', 'node_modules/left-pad/index.js': 'x' });
  say(p, '/potato loop-fragile');
  assert.match(cycle(p, 1).json.systemMessage, /reached loop\.maxCycles/);
  const files = sh(p.dir, 'git', ['show', '--name-only', '--format=', 'HEAD']);
  assert.match(files, /\.potato\/loop\/001\/4-audit\.md/);
  assert.doesNotMatch(files, /__pycache__|node_modules/);
});

test('loop: a human stop holds even if a hook or driver writes the state it read just before', () => {
  const p = setup();
  say(p, '/potato loop-fragile');
  cli(p, ['loop', 'stop']);
  const stale = { ...state(p), active: true };
  delete stale.ended;
  fs.writeFileSync(path.join(p.state, 'loop.json'), JSON.stringify(stale));
  assert.match(say(p, '/potato loop').json.reason, /not running.*stopped by the human/);
  assert.notEqual((stop(p).json || {}).decision, 'block');
});

test('loop: a stop that lands while the cycle is being committed ends the loop, and says which cycle', () => {
  const p = setup();
  const node = process.execPath.replace(/\\/g, '/');
  write(p.dir, { '.git/hooks/pre-commit': `#!/bin/sh\n"${node}" "${ROOT.replace(/\\/g, '/')}/cli/potato.js" loop stop >/dev/null\n` });
  fs.chmodSync(path.join(p.dir, '.git/hooks/pre-commit'), 0o755);
  say(p, '/potato loop-fragile');
  const r = cycle(p, 1);
  assert.notEqual(r.json.decision, 'block');
  assert.match(r.json.systemMessage, /stopped by the human in cycle 1\./);
  assert.equal(state(p).active, false);
  assert.match(log(p), /^potato loop cycle 1: Idea 1\n/);
});

// Stands in for `claude -p`: does whatever phase the loop is in and stops, through the real Stop hook, until let go.
const FAKE = `
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
if (!/^potato loop \\(indestructible\\), cycle \\d+/.test(fs.readFileSync(0, 'utf8'))) {
  console.error('no loop prompt on stdin');
  process.exit(3);
}
fs.appendFileSync(path.join(process.env.POTATO_STATE_DIR, 'budgets'), process.argv[process.argv.indexOf('--max-budget-usd') + 1] + '\\n');
eval(process.env.FAKE_DO || '');
const sid = 'fake-' + process.pid + '-' + Date.now();
const t = path.join(process.env.POTATO_STATE_DIR, sid + '.jsonl');
fs.writeFileSync(t, '');
for (let i = 0; i < 20 && process.env.FAKE_WORK; i++) {
  const loop = JSON.parse(fs.readFileSync(path.join(process.env.POTATO_STATE_DIR, 'loop.json'), 'utf8'));
  if (!loop.active) break;
  const n = ['research', 'challenge', 'build', 'audit'].indexOf(loop.phase) + 1;
  const rel = '.potato/loop/' + String(loop.cycle).padStart(3, '0') + '/' + n + '-' + loop.phase + '.md';
  fs.mkdirSync(path.dirname(rel), { recursive: true });
  fs.writeFileSync(rel, '# cycle ' + loop.cycle + ' ' + loop.phase + '\\n');
  if (loop.phase === 'build') fs.writeFileSync('src' + loop.cycle + '.txt', 'x\\n');
  if (n === 2 || n === 4) fs.appendFileSync(t, JSON.stringify({ subagent_type: n === 2 ? 'potato:adversary' : 'potato:reviewer' }) + '\\n');
  const r = spawnSync(process.execPath, [process.env.FAKE_HOOK], { input: JSON.stringify({ session_id: sid, cwd: process.cwd(), hook_event_name: 'Stop', transcript_path: t }), encoding: 'utf8' });
  if (!r.stdout.trim() || JSON.parse(r.stdout).decision !== 'block') break;
}
console.log(JSON.stringify({ type: 'result', total_cost_usd: 0.25 }));
`;

function driverEnv(p, extra) {
  const fake = path.join(p.state, 'fake-claude.js');
  fs.writeFileSync(fake, FAKE);
  return { ...GIT, POTATO_CLAUDE: fake, FAKE_HOOK: path.join(ROOT, 'hooks', 'potato-gate.js'), FAKE_WORK: '1', POTATO_LOOP_BACKOFF_MS: '1', ...(extra || {}) };
}

test('loop indestructible: the driver runs one fresh session per cycle, adds up the cost, and honours maxCycles', () => {
  const p = setup({ loop: { maxCycles: 2, maxCost: 9 } });
  const r = cli(p, ['loop', 'run', '--goal', 'tidy up'], driverEnv(p));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /loop ended: reached loop\.maxCycles \(2\)/);
  assert.match(log(p), /^potato loop cycle 2: cycle 2 research\npotato loop cycle 1: cycle 1 research\n/);
  const s = state(p);
  assert.equal(s.costUsd, 0.5);
  assert.equal(s.goal, 'tidy up');
  assert.equal(budgets(p), '9.00 8.75', 'each session is given what is left');
  assert.match(cli(p, ['loop', 'status']).out, /not running.*maxCycles.*\$0\.50 spent/);
});

test('loop indestructible: the driver will not run on settings it cannot read, whose caps may be gone', () => {
  const p = setup({ loop: { maxCost: 0.2 } });
  write(p.dir, { '.potato/config.json': '{"loop":{"maxCost":0.2},}' }); // a trailing comma
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'typo']);
  // Without the checks the driver runs uncapped and never ends: the timeout makes that a failure, not a hang.
  const env = { ...process.env, POTATO_STATE_DIR: p.state, ...driverEnv(p) };
  delete env.CLAUDE_PROJECT_DIR;
  delete env.POTATO_MODE;
  const run = () => spawnSync(process.execPath, [path.join(ROOT, 'cli', 'potato.js'), 'loop', 'run'], { cwd: p.dir, encoding: 'utf8', env, timeout: 60000 });
  const branch = () => sh(p.dir, 'git', ['branch', '--show-current']).trim();
  const before = branch();

  // Starting: refused before any branch is made, and it says why.
  const refused = run();
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /\.potato\/config\.json: is not valid JSON .*Fix it first: the loop runs unattended on these settings/);
  assert.equal(branch(), before, 'no loop branch was made');
  assert.equal(fs.existsSync(path.join(p.state, 'loop.json')), false);

  // Running: a loop already under way stops at the next round rather than run without its caps.
  fs.writeFileSync(path.join(p.state, 'loop.json'), JSON.stringify({ id: 'x', kind: 'indestructible', active: true, cycle: 1, phase: 'research', branch: before, nudges: 0, costUsd: 0 }));
  const stopped = run();
  assert.match(stopped.stdout, /loop ended: \.potato\/config\.json: is not valid JSON .*Fix it, then start the loop again/);
  assert.equal(state(p).costUsd, 0, 'no session was started');
  assert.doesNotMatch(log(p), /potato loop cycle/);
});

test('loop indestructible: maxCost is checked after every session', () => {
  const p = setup({ loop: { maxCost: 0.2 } });
  const r = cli(p, ['loop', 'run'], driverEnv(p));
  assert.match(r.out, /loop ended: spent \$0\.25 of loop\.maxCost/);
  assert.equal(state(p).cycle, 2);
  assert.doesNotMatch(log(p), /cycle 2/, 'no session is started once the cap is spent');
});

test('loop indestructible: a lock left by an earlier version counts while its pid runs, and is taken over once it does not', () => {
  const p = setup({ loop: { maxCycles: 1, maxCost: 9 } });
  fs.writeFileSync(path.join(p.state, 'loop.json'), JSON.stringify({ id: 'x', kind: 'indestructible', active: true, cycle: 1, phase: 'research', branch: 'b', nudges: 0 }));
  const lock = path.join(p.state, 'loop.lock');
  fs.writeFileSync(lock, String(process.pid));
  const refused = cli(p, ['loop', 'run'], driverEnv(p));
  assert.equal(refused.code, 1);
  assert.match(refused.err, new RegExp(`a driver is already running this loop \\(pid ${process.pid}\\)`));

  fs.writeFileSync(lock, String(spawnSync(process.execPath, ['-e', '']).pid));
  const r = cli(p, ['loop', 'run'], driverEnv(p));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /loop ended: reached loop\.maxCycles \(1\)/);
  assert.equal(fs.existsSync(lock), false);
});

test('loop indestructible: claude is started through the shell on Windows (npm installs it as a .cmd) with the prompt on stdin', () => {
  const p = setup({ loop: { maxCycles: 1, maxCost: 9 } });
  const e = driverEnv(p);
  const shim = path.join(p.state, process.platform === 'win32' ? 'fake claude.cmd' : 'fake-claude');
  fs.writeFileSync(shim, process.platform === 'win32' ? `@"${process.execPath}" "${e.POTATO_CLAUDE}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${e.POTATO_CLAUDE}" "$@"\n`, { mode: 0o755 });
  const r = cli(p, ['loop', 'run'], { ...e, POTATO_CLAUDE: shim });
  assert.match(r.out, /loop ended: reached loop\.maxCycles \(1\)/, r.out + r.err);
  assert.doesNotMatch(r.err, /DeprecationWarning/);
});

test('loop indestructible: sessions that make no progress end the loop instead of retrying forever', () => {
  const p = setup({ loop: { maxCost: 9 } });
  const r = cli(p, ['loop', 'run'], driverEnv(p, { FAKE_WORK: '' }));
  assert.match(r.out, /loop ended: 5 sessions in a row made no progress/);
});

test('loop indestructible from the prompt: the driver is started detached and the prompt never reaches the model', () => {
  const p = setup({ loop: { maxCost: 9 } });
  const r = hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: '/potato loop-indestructible' }, driverEnv(p, { FAKE_WORK: '' }));
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /indestructible\) started on branch potato\/loop-.*driver pid \d+/);
  const until = Date.now() + 20000;
  while (state(p).active && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  assert.match(state(p).ended.reason, /made no progress/);
  assert.match(fs.readFileSync(path.join(p.state, 'loop.log'), 'utf8'), /cycle 1, research: starting a session/);
});

const budgets = (p) => fs.readFileSync(path.join(p.state, 'budgets'), 'utf8').trim().split('\n').join(' ');
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const waitFor = (what, ok) => {
  for (const until = Date.now() + 20000; !ok(); pause(50)) assert.ok(Date.now() < until, `timed out waiting for ${what}`);
};
const branchOf = (p) => sh(p.dir, 'git', ['branch', '--show-current']).trim();

test('loop indestructible: without a cost cap it does not start, and says how to set one; --max-cost sets it for one loop', () => {
  const p = setup();
  const e = driverEnv(p, { FAKE_WORK: '' });
  const ask = (prompt) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt }, e).json.reason;
  const before = branchOf(p);
  assert.match(ask('/potato loop-indestructible tidy'), /not started: .*needs a cost cap.*"loop": \{ "maxCost": 20 \}.*--max-cost 20/);
  assert.match(ask('/potato loop-indestructible tidy --max-cost'), /not started: --max-cost needs an amount/);
  assert.match(ask('/potato loop-fragile --max-cost 5'), /not started: --max-cost is for the indestructible loop only/);
  assert.match(cli(p, ['loop', 'run'], e).err, /needs a cost cap/);
  assert.match(cli(p, ['loop', 'run', '--max-cots', '5'], e).err, /not --maxCots/);
  assert.match(cli(p, ['loop', 'run', '--max-cost', '-1'], e).err, /--max-cost needs an amount/);
  assert.equal(branchOf(p), before, 'no loop branch was made');
  assert.equal(fs.existsSync(path.join(p.state, 'budgets')), false, 'no session was started');

  assert.match(ask('/potato loop-indestructible --max-cost 0.5 tidy up'), /started on branch.*It stops at \$0\.50/);
  waitFor('the loop to end', () => !state(p).active);
  assert.equal(state(p).goal, 'tidy up');
  assert.match(state(p).ended.reason, /spent \$0\.50 of loop\.maxCost/);
  assert.equal(budgets(p), '0.50 0.25');
});

test('loop indestructible: it neither starts nor goes on in off or advise mode, where nothing would hold the session back', () => {
  for (const mode of ['off', 'advise']) {
    const p = setup({ mode, loop: { maxCost: 9 } });
    assert.match(cli(p, ['loop', 'run'], driverEnv(p, { FAKE_WORK: '' })).err, new RegExp(`mode is "${mode}"`));
    assert.doesNotMatch(branchOf(p), /potato\/loop/);
  }
  const p = setup({ loop: { maxCost: 9 } });
  assert.match(cli(p, ['loop', 'run'], driverEnv(p, { FAKE_WORK: '', POTATO_MODE: 'advise' })).err, /mode is "advise"/, 'POTATO_MODE counts too');

  // Changed while it runs: the driver sees it before the next session.
  const advise = "fs.writeFileSync('.potato/config.json', JSON.stringify({ mode: 'advise', tdd: { enabled: false }, loop: { maxCost: 9 } }));";
  assert.match(cli(p, ['loop', 'run'], driverEnv(p, { FAKE_WORK: '', FAKE_DO: advise })).out, /loop ended: potato's mode is "advise"/);
  assert.equal(budgets(p), '9.00', 'one session, not five');

  // Set for the session only, where the driver cannot see it: the Stop hook does.
  const q = setup({ loop: { maxCost: 9, maxCycles: 1 } });
  assert.match(cli(q, ['loop', 'run'], driverEnv(q, { FAKE_DO: "process.env.POTATO_MODE = 'off';" })).out, /loop ended: potato's mode is "off"/);
  assert.equal(state(q).phase, 'research');
});

test('loop indestructible: a session that dies without saying what it cost counts as all it was allowed', () => {
  const p = setup({ loop: { maxCost: 2 } });
  const r = cli(p, ['loop', 'run'], driverEnv(p, { FAKE_DO: "console.error('out of memory'); process.exit(7);" }));
  assert.match(r.out, /loop ended: spent \$2\.00 of loop\.maxCost \(\$2\.00\)\. The last session ended \(exit 7: out of memory\) without saying what it cost/);
  assert.equal(budgets(p), '2.00');
  assert.match(cli(p, ['loop', 'status']).out, /\$2\.00 spent \(\$2\.00 of it assumed/);
});

// A session that starts one ordinary command and, except on Windows, two that leave its process group: one in a group
// of its own, as Claude Code runs shell commands, and one whose parent has gone. Then it hangs.
function hanging(p) {
  const beat = path.join(p.state, 'beat.js');
  fs.writeFileSync(beat, BEATS['beat.js']);
  const all = process.platform === 'win32' ? 1 : 3;
  const run = (stdio, detached) => `spawn(process.execPath, [${JSON.stringify(beat)}], { stdio: '${stdio}', detached: ${detached} });`;
  const code = [
    "const { spawn } = require('child_process');",
    run('inherit', false),
    ...(all === 1 ? [] : [run('inherit', true), `spawnSync(process.execPath, ['-e', ${JSON.stringify(`require('child_process').${run('ignore', true)} process.exit()`)}]);`]),
    // Not a child to wait for: Windows ends the children first, and this would go on and report a cost.
    'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120000);',
  ].join('\n');
  return driverEnv(p, { FAKE_DO: code });
}
// Nobody sees a detached driver, so when it does not get there the failure shows what it left behind.
function beating(p) {
  try {
    waitFor('the session to be at work', () => fs.existsSync(path.join(p.dir, 'beats')) && fs.statSync(path.join(p.dir, 'beats')).size > 10);
  } catch (e) {
    const left = fs.readdirSync(p.state).filter((n) => /^(loop\.|budgets)/.test(n));
    e.message += left.map((n) => `\n--- ${n}\n${fs.readFileSync(path.join(p.state, n), 'utf8')}`).join('');
    throw e;
  }
}
function startDetached(p, e, args) {
  const said = hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: `/potato loop-indestructible ${args || ''}` }, e).json.reason;
  assert.match(said, /driver pid \d+/);
  beating(p);
  return Number(said.match(/driver pid (\d+)/)[1]);
}

test('loop off ends the session that is running and everything it started, at once, and counts its unknown cost', () => {
  const p = setup({ loop: { maxCost: 3 } });
  startDetached(p, hanging(p));
  const said = say(p, '/potato loop off').json.reason;
  assertBeatsStop(p);
  assert.match(said, /stopped in cycle 1 \(research\)\. The session it was running has been ended/);
  const s = state(p);
  assert.deepEqual([s.active, s.costUsd, s.assumedUsd], [false, 3, 3]);
  assert.match(say(p, '/potato loop off').json.reason, /none is running/);
});

test('loop off waits for a driver whose start time could not be read, as on a busy Windows, but trusts no pid from elsewhere', () => {
  const p = setup({ loop: { maxCost: 3 } });
  const lock = path.join(p.state, 'loop.lock.1');
  const rewrite = (change) => fs.writeFileSync(lock, JSON.stringify({ ...JSON.parse(fs.readFileSync(lock, 'utf8')), ...change }));
  startDetached(p, hanging(p));
  rewrite({ started: null });
  assert.match(say(p, '/potato loop off').json.reason, /The session it was running has been ended/);
  assertBeatsStop(p);

  fs.rmSync(path.join(p.dir, 'beats'));
  startDetached(p, hanging(p));
  const [held] = fs.readdirSync(p.state).filter((n) => n.startsWith('loop.lock'));
  fs.writeFileSync(path.join(p.state, held), JSON.stringify({ pid: 999999999, started: '1', platform: 'elsewhere' }));
  assert.match(say(p, '/potato loop off').json.reason, /NOT CONFIRMED/);
  assertBeatsStop(p);
});

test('loop: when the driver died, the session it left is still ended, by loop off or by the next driver', () => {
  const p = setup({ loop: { maxCycles: 1 } });
  const e = hanging(p);
  const driver = () => process.kill(startDetached(p, e, '--max-cost 3'), 'SIGKILL');
  driver();
  const said = cli(p, ['loop', 'stop']).out;
  assertBeatsStop(p);
  assert.match(said, /The session it was running has been ended/);

  fs.rmSync(path.join(p.dir, 'beats'));
  driver();
  const again = cli(p, ['loop', 'run'], driverEnv(p));
  assert.match(again.err, /spent \$3\.00 of loop\.maxCost \(\$3\.00\)\. To go on, raise it/, 'the dead session is counted');
  assertBeatsStop(p);
  assert.equal(state(p).active, true, 'and the loop can be taken up again');
  assert.match(cli(p, ['loop', 'run', '--max-cost', '5'], driverEnv(p)).out, /allowed \$2\.00[\s\S]*loop ended: reached loop\.maxCycles/);
});

test('a process that ends while it is asked when it started has ended; that is not "cannot tell"', () => {
  const code = `
    if (process.platform !== 'win32') Object.defineProperty(process, 'platform', { value: 'darwin' });
    const kill = process.kill;
    let looks = 0;
    process.kill = (pid, name) => (name === 0 && !looks++ ? true : kill.call(process, pid, name));
    const { startedAt } = require(${JSON.stringify(path.join(ROOT, 'hooks', 'lib', 'tree.js'))});
    const gone = require('child_process').spawnSync(process.execPath, ['-e', '']).pid;
    console.log(JSON.stringify([startedAt(gone), typeof startedAt(process.pid)]), looks);`;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  assert.match(r.stdout, /^\["","string"\] [2-9]/, r.stderr);
});

test('loop indestructible: a second driver is refused however old the lock looks, as it does after the machine slept', () => {
  const p = setup({ loop: { maxCost: 3 } });
  const pid = startDetached(p, hanging(p));
  const old = new Date(Date.now() - 24 * 3600000);
  for (const f of fs.readdirSync(p.state).filter((n) => n.startsWith('loop.lock'))) fs.utimesSync(path.join(p.state, f), old, old);
  const r = cli(p, ['loop', 'run'], driverEnv(p, { FAKE_WORK: '' }));
  assert.match(r.err, new RegExp(`a driver is already running this loop \\(pid ${pid}\\)`));
  assert.equal(budgets(p), '3.00', 'only the first started a session');
  say(p, '/potato loop off');
});

test("loop indestructible: of several drivers that find a dead one's lock at the same moment, one drives", async () => {
  const p = setup();
  fs.writeFileSync(path.join(p.state, 'loop.json'), JSON.stringify({ id: 'x', kind: 'indestructible', active: true, cycle: 1, phase: 'research', branch: 'b', nudges: 0 }));
  // A running pid that started at another time: the driver's old pid, now another program's.
  const place = process.platform === 'linux' ? { boot: fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() } : {};
  fs.writeFileSync(path.join(p.state, 'loop.lock.4'), JSON.stringify({ pid: process.pid, started: 'earlier', platform: process.platform, ...place }));
  const env = { ...process.env, ...driverEnv(p, { FAKE_DO: 'spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 120000)"]);' }), POTATO_STATE_DIR: p.state };
  delete env.CLAUDE_PROJECT_DIR;
  delete env.POTATO_MODE;
  let refused = 0;
  const ends = Array.from({ length: 6 }, () => {
    const c = spawn(process.execPath, [path.join(ROOT, 'cli', 'potato.js'), 'loop', 'run', '--max-cost', '3'], { cwd: p.dir, env, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d) => (err += d));
    return new Promise((ok) => c.on('close', () => ok((refused += /driver/.test(err) ? 1 : 0))));
  });
  for (const until = Date.now() + 30000; refused < 5 && Date.now() < until; ) await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(refused, 5);
  assert.deepEqual(fs.readdirSync(p.state).filter((n) => n.startsWith('loop.lock')), ['loop.lock.5']);
  waitFor('the session', () => fs.existsSync(path.join(p.state, 'budgets')));
  assert.equal(budgets(p), '3.00');
  // Not cli(): it would keep this process from collecting the driver, which then looks alive on macOS.
  spawn(process.execPath, [path.join(ROOT, 'cli', 'potato.js'), 'loop', 'stop'], { cwd: p.dir, env, stdio: 'ignore' });
  await Promise.all(ends);
  assert.equal(state(p).active, false);
});

test('loop indestructible: ending the driver ends its session too, and the loop can be resumed', { skip: process.platform === 'win32' && 'Windows has no signal a program can answer' }, () => {
  const p = setup({ loop: { maxCost: 3 } });
  process.kill(startDetached(p, hanging(p)), 'SIGTERM');
  waitFor('the driver to say so', () => /interrupted/.test(fs.readFileSync(path.join(p.state, 'loop.log'), 'utf8')));
  assertBeatsStop(p);
  assert.equal(state(p).active, true);
});

test('loop with tdd: seams come before research, the adversary is given them, and the build note must name the red run', () => {
  const p = setup({ tdd: { enabled: true } });
  const started = say(p, '/potato loop-fragile add a retry');
  assert.match(started.json.hookSpecificOutput.additionalContext, /cycle 1, phase 1 of 5: seams[\s\S]*Goal: add a retry[\s\S]*0-seams\.md/);
  assert.equal(say(p, 'how is it going?').json, null, 'the loop has nobody to confirm seams with, so its session gets no reminder to ask');
  assert.match(stop(p).json.reason, /seams phase is not done: \.potato\/loop\/001\/0-seams\.md is missing/);
  note(p, 1, 0, 'seams', 'cli: tests/cli.test.js\n');
  assert.match(stop(p).json.reason, /phase 2 of 5: research[\s\S]*0-seams\.md/);
  note(p, 1, 1, 'research', '# Idea\n');
  assert.match(stop(p).json.reason, /phase 3 of 5: challenge[\s\S]*0-seams\.md/);
  note(p, 1, 2, 'challenge', 'holds\n');
  subagent(p, 'adversary');
  assert.match(stop(p).json.reason, /phase 4 of 5: build[\s\S]*Red:/);
  note(p, 1, 3, 'build', 'ok\n');
  assert.match(stop(p).json.reason, /build phase is not done[\s\S]*no `Red:` line/);
  note(p, 1, 3, 'build', 'Red: the retry test failed with ECONNRESET before the fix\n');
  assert.match(stop(p).json.reason, /phase 5 of 5: audit/);
  note(p, 1, 4, 'audit', 'ok\n');
  subagent(p, 'reviewer');
  assert.match(stop(p).json.reason, /cycle 2, phase 1 of 5: seams[\s\S]*\.potato\/loop\/001\/0-seams\.md/);
  assert.match(log(p), /potato loop cycle 1: Idea/);

  const q = setup({ tdd: { enabled: true } });
  assert.match(say(q, '/potato loop-fragile').json.hookSpecificOutput.additionalContext, /No goal was given[\s\S]*map the seams/);

  const r = setup({ tdd: { enabled: true, confirm: true } });
  start(r);
  say(r, '/potato loop-fragile add a retry');
  assert.equal(say(r, 'how is it going?').json, null, 'tdd.confirm does not make a loop wait');
  write(r.dir, { 'src/a.js': 'exports.a = 2;\n' });
  assert.match(stop(r).json.reason, /✗ tdd[\s\S]*at a seam you named/, 'and no human agreed a seam in one');
  assert.equal(say(r, 'Quick prototype, no tests please.').json, null, 'a loop keeps the test rule');
  say(r, "No, don't use var anywhere in this codebase");
  assert.match(stop(r).json.reason, /✗ tdd[\s\S]*✗ open corrections/, 'and holds the turn for a correction');
});
