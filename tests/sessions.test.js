'use strict';
// Several sessions in one folder, work still running in the background, and forked sessions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, project, write, hook, start, config, sh, PASS, FAIL } = require('./helpers');

function repo(run = FAIL) {
  const p = project({ 'src/a.js': 'const a = 1;\n' });
  config(p, { report: { required: false }, checks: [{ name: 'unit', kind: 'test', run }] });
  sh(p.dir, 'git', ['add', '-A']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'config']);
  return p;
}
const as = (p, sid) => ({ ...p, sid });
const stop = (p, extra) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop', ...extra }).json;
const uses = (p, tool_name, tool_input) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name, tool_input });
const edit = (p, rel, text) => {
  write(p.dir, { [rel]: text });
  hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(p.dir, rel), content: text } });
};
const state = (p) => JSON.parse(fs.readFileSync(path.join(p.state, 'sessions', `${p.sid}.json`), 'utf8'));

// Session b beside session a, which has edited src/a.js.
function two(during) {
  const a = repo();
  const b = as(a, 'b');
  start(a);
  start(b);
  if (during) during(b);
  edit(a, 'src/a.js', 'const a = 2;\n');
  return { a, b };
}

test('sessions: one that changed nothing is told about another\'s files, once, and not blocked', () => {
  const { a, b } = two((s) => uses(s, 'Bash', { command: 'git log --oneline | head -3 && ls src; rg -n "a = 1" src 2>/dev/null' }));
  const r = stop(b);
  assert.equal(r.decision, undefined);
  assert.match(r.systemMessage, /this session changed nothing.*src\/a\.js.*not checked here/);
  assert.equal(stop(b), null);
  assert.equal(stop(a).decision, 'block', 'the session that made the change is still held');
  // Nothing was certified: its first own edit puts it under the gate, for the whole tree.
  edit(b, 'src/b.js', 'const b = 1;\n');
  assert.equal(stop(b).decision, 'block');
});

for (const [what, tool, input] of [
  ['an opaque command', 'Bash', { command: 'node build.js' }],
  ['a redirect', 'Bash', { command: 'echo "const a = 3;" > src/a.js' }],
  ['find -delete', 'Bash', { command: 'find src -name a.js -delete' }],
  ['git log --output', 'Bash', { command: 'git log --output=src/a.js' }],
  ['a commit', 'Bash', { command: 'git commit -am x' }],
  ['PowerShell', 'PowerShell', { command: 'Set-Content src/a.js x' }],
  ['a monitor', 'Monitor', { command: './gen.sh' }],
  ['an MCP tool', 'mcp__files__write', { file_path: 7 }],
])
  test(`sessions: ${what} keeps a session under the gate beside another`, () => {
    const { b } = two((s) => assert.equal(uses(s, tool, input).json, null));
    assert.equal(stop(b).decision, 'block');
  });

test('sessions: one that ended, or crashed hours ago, no longer accounts for the changes', () => {
  const ended = two();
  hook(ended.a, 'potato-end.js', { hook_event_name: 'SessionEnd', reason: 'exit' });
  assert.equal(stop(ended.b).decision, 'block');

  const crashed = two();
  const dir = path.join(crashed.a.state, 'sessions');
  const old = new Date(Date.now() - 5 * 3600 * 1000);
  for (const f of fs.readdirSync(dir).filter((n) => n.startsWith('s1.'))) fs.utimesSync(path.join(dir, f), old, old);
  assert.equal(stop(crashed.b).decision, 'block');
});

test('sessions: changes no other session made are gated as before', () => {
  const a = repo();
  const b = as(a, 'b');
  start(a);
  start(b);
  write(a.dir, { 'src/a.js': 'const a = 2;\n' });
  assert.equal(stop(b).decision, 'block');
});

const agent = { id: 't1', type: 'subagent', status: 'running', description: 'fix the parser', agent_type: 'general-purpose' };
const shell = (command) => ({ id: 't2', type: 'shell', status: 'running', description: 'background', command });

test('background: the gate waits for an agent, uses no attempt, and runs once it is done', () => {
  const p = repo();
  start(p);
  edit(p, 'src/a.js', 'const a = 2;\n');
  const before = state(p).lastGreen;
  const r = stop(p, { background_tasks: [agent], session_crons: [] });
  assert.equal(r.decision, undefined);
  assert.match(r.systemMessage, /not checked yet.*agent "fix the parser"/);
  assert.equal(stop(p, { background_tasks: [agent] }), null, 'said once for each task');
  assert.deepEqual([state(p).blocks, state(p).lastGreen, state(p).gate], [0, before, undefined]);
  assert.match(stop(p, { background_tasks: [] }).reason, /attempt 1\/5/);
});

test('background: with nothing to check there is nothing to say', () => {
  const p = repo();
  start(p);
  assert.equal(stop(p, { background_tasks: [agent] }), null);
});

test('background: a command that may write holds the gate up for a while; a server, a reader or a cron never does', () => {
  const p = repo();
  start(p);
  for (const c of ['npm run dev', 'npx vitest --watch', 'tail -f app.log', 'sleep 600']) {
    edit(p, 'src/a.js', `const a = '${c}';\n`); // red again with nothing changed would hand back instead
    assert.equal(stop(p, { background_tasks: [shell(c)] }).decision, 'block', c);
  }
  const other = as(p, 's2');
  start(other);
  edit(other, 'src/a.js', 'const a = 3;\n');
  assert.equal(stop(other, { session_crons: [{ id: 'c', schedule: '* * * * *', recurring: true, prompt: 'x' }], background_tasks: [{ id: 'm', type: 'monitor', status: 'running', command: './poll.sh' }] }).decision, 'block');
  assert.match(stop(other, { background_tasks: [shell('./codegen.sh')] }).systemMessage, /command "background".*after 10 minutes/);
  // Eleven minutes on it is still there: not something to wait for any longer.
  const s = state(other);
  s.waiting.t2 -= 11 * 60 * 1000;
  fs.writeFileSync(path.join(p.state, 'sessions', 's2.json'), JSON.stringify(s));
  edit(other, 'src/a.js', 'const a = 4;\n');
  assert.equal(stop(other, { background_tasks: [shell('./codegen.sh')] }).decision, 'block');
});

test('background: a tree the session left stays owed while the gate waits', () => {
  const p = repo();
  const env = { CLAUDE_PROJECT_DIR: p.dir };
  start(p, env);
  edit(p, 'src/a.js', 'const a = 2;\n');
  const tree = path.join(p.dir, '.claude', 'worktrees', 'w');
  sh(p.dir, 'git', ['worktree', 'add', '-q', tree, '-b', 'w']);
  const there = (extra) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop', cwd: tree, ...extra }, env).json;
  assert.match(there({ background_tasks: [agent] }).systemMessage, /not checked yet/);
  assert.equal(there({ background_tasks: [] }).decision, 'block');
});

test('background: a loop waits for its agent without moving on or nagging', () => {
  const p = repo(PASS);
  start(p);
  hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: '/potato loop-fragile tidy' });
  edit(p, 'src/a.js', 'const a = 2;\n');
  assert.equal(stop(p, { background_tasks: [agent] }).decision, undefined);
  assert.equal(stop(p, { background_tasks: [] }).decision, 'block');
});

test('fork: a forked session is matched, instructed and measured from where it began', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  assert.ok(hooks.SessionStart[0].matcher.split('|').includes('fork'));
  const p = as(repo(), 'forked');
  write(p.dir, { 'src/a.js': 'const a = 2;\n' });
  const r = hook(p, 'potato-activate.js', { hook_event_name: 'SessionStart', source: 'fork' });
  assert.match(r.json.hookSpecificOutput.additionalContext, /potato/i);
  assert.deepEqual(state(p).baseline.dirty, ['src/a.js']);
  // The conversation has history, so the first prompt here can already be a correction.
  const said = hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: "No, don't use var, I told you to use const" });
  assert.match(said.json.hookSpecificOutput.additionalContext, /reads as a correction/);
});
