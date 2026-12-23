'use strict';
// A session that moves between git worktrees. Claude Code leaves CLAUDE_PROJECT_DIR where the session started and
// only the hook input's cwd follows, so every hook here gets both, as it would live.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { project, write, hook, cli, sh } = require('./helpers');

const RULES = JSON.stringify({ rules: [{ id: 'no-var', pattern: '\\bvar\\s', message: 'Use const or let.' }] });
// Red when src/a.js holds BAD, and counts its runs per tree outside the repository.
const unit = `node -e "const fs=require('fs'),p=require('path');fs.appendFileSync(p.join(process.env.POTATO_STATE_DIR,'runs-'+p.basename(process.cwd())),'x');process.exit(/BAD/.test(fs.readFileSync('src/a.js','utf8'))?1:0)"`;
const FILES = { 'src/a.js': 'const a = 1;\n', 'tests/a.test.js': 'ok();\n', '.potato/rules.json': RULES };
const CFG = { tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: unit }] };

// at(dir) is the same session with Claude in dir.
function repo(files, cfg) {
  const p = project({ ...FILES, '.potato/config.json': JSON.stringify({ ...CFG, ...cfg }), ...files });
  p.at = (dir) => {
    const run = (script, input) => {
      const r = hook(p, script, { cwd: dir, ...input }, { CLAUDE_PROJECT_DIR: p.dir });
      assert.equal(r.code, 0, r.stderr);
      return r.json;
    };
    return {
      start: () => run('potato-activate.js', { source: 'startup' }),
      bash: (command, more) => run('potato-guard.js', { tool_name: 'Bash', tool_input: { command }, ...more }),
      // As Claude Code runs an edit: the guard, the write, the per-edit checks.
      edit: (rel, text, more) => {
        const input = { tool_name: 'Write', tool_input: { file_path: path.resolve(dir, rel), content: text }, ...more };
        const refused = run('potato-guard.js', input);
        if (refused) return refused;
        write(dir, { [rel]: text });
        return run('potato-sense.js', input);
      },
      say: (prompt) => run('potato-prompt.js', { prompt }),
      stop: () => run('potato-gate.js', {}),
    };
  };
  p.worktree = (dir) => {
    sh(p.dir, 'git', ['worktree', 'add', '-q', '--detach', dir]);
    return dir;
  };
  p.runs = (dir) => {
    const f = path.join(p.state, `runs-${path.basename(dir)}`);
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').length : 0;
  };
  return p;
}

test('worktree: edits in a worktree entered during the session are linted, guarded and gated there', () => {
  const p = repo();
  p.at(p.dir).start();
  const wt = p.worktree(`${p.dir}-wt`);
  write(wt, { 'src/mine.js': 'var theirs = 1;\n' }); // there before Claude arrives, after the worktree was made
  // Older than the session, so what is uncommitted in it may be somebody's.
  const made = path.resolve(wt, fs.readFileSync(path.join(wt, '.git'), 'utf8').slice(8).trim(), 'commondir');
  fs.utimesSync(made, new Date(0), new Date(0));
  const there = p.at(wt);
  assert.match(there.bash('rm tests/a.test.js').hookSpecificOutput.permissionDecisionReason, /deletes test files \(tests\/a\.test\.js\)/);
  assert.match(there.edit('src/a.js', 'var a = "BAD";\n').reason, /src\/a\.js:1 {2}\[no-var\]/);
  const red = there.stop();
  assert.equal(red.decision, 'block');
  assert.match(red.reason, /\[no-var\]/);
  assert.doesNotMatch(red.reason, /mine\.js/, 'what was there before is not this session\'s');
  assert.match(red.systemMessage, /this session moved to .*Already uncommitted and not gated: src\/mine\.js/);
  there.edit('src/a.js', 'const a = "BAD";\n');
  assert.match(there.stop().reason, /✗ unit/);
  there.edit('src/a.js', 'const a = 2;\n');
  assert.match(there.stop().systemMessage, /✓ unit/);
  assert.equal(p.runs(p.dir), 0, 'the tree it left was clean, so its checks did not run');
});

test('worktree: one made and filled by a single command is gated, and one inside the project does not wake its gate', () => {
  const p = repo();
  p.at(p.dir).start();
  const wt = p.worktree(path.join(p.dir, '.claude', 'worktrees', 'x')); // where Claude Code puts them, not ignored here
  write(wt, { 'src/a.js': 'const a = "BAD";\n' });
  assert.match(p.at(wt).stop().reason, /✗ unit/);
  write(wt, { 'src/a.js': 'const a = 3;\n' });
  assert.match(p.at(wt).stop().systemMessage, /✓ unit/);
  assert.equal(p.at(p.dir).stop(), null);
  assert.equal(p.runs(p.dir), 0);
});

test('worktree: work left red in the tree that was left is still gated; what others change there later is not', () => {
  const p = repo();
  const wt = p.worktree(`${p.dir}-wt`);
  const main = p.at(p.dir);
  const there = p.at(wt);
  main.start();
  main.edit('src/a.js', 'const a = "BAD";\n');
  there.bash('ls');
  const red = there.stop();
  assert.equal(red.decision, 'block');
  assert.ok(red.reason.startsWith(`In ${p.dir}, a worktree this session changed and then left:`), red.reason);
  assert.match(red.reason, /✗ unit/);
  // Back in the main tree it is gated as usual, and the worktree owes nothing.
  main.edit('src/a.js', 'const a = 2;\n');
  assert.match(main.stop().systemMessage, /^potato ✓ unit/);
  there.bash('ls');
  write(p.dir, { 'src/a.js': 'const a = "BAD, says somebody else";\n' });
  assert.equal(there.stop(), null);
  // The other way round: a worktree left red holds the agent after it returned.
  write(p.dir, { 'src/a.js': 'const a = 2;\n' });
  there.edit('src/a.js', 'const a = "BAD";\n');
  assert.match(main.stop().reason, /-wt, a worktree this session changed[\s\S]*✗ unit/);
});

test('worktree: a subfolder, a submodule or another repository does not move the root', () => {
  const p = repo();
  const other = project({ 'src/a.js': 'const a = 1;\n' });
  sh(p.dir, 'git', ['-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', other.dir, 'sub']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'sub']);
  p.at(p.dir).start();
  write(p.dir, { 'src/a.js': 'const a = "BAD";\n' });
  for (const dir of [path.join(p.dir, 'src'), path.join(p.dir, 'sub', 'src'), other.dir]) {
    const f = path.join(p.state, 'sessions', 's1.json');
    const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    delete s.lastRed; // or the second stop would hand back
    fs.writeFileSync(f, JSON.stringify(s));
    assert.match(p.at(dir).stop().reason, /^potato gate: RED[\s\S]*✗ unit/, dir);
  }
});

test('worktree: the mode, the prompt and open corrections go along, and potato in a subdirectory is found there', () => {
  const p = repo({}, { ratchet: { block: true } });
  const wt = p.worktree(`${p.dir}-wt`);
  const main = p.at(p.dir);
  const there = p.at(wt);
  main.start();
  main.say('hello');
  main.say('No, never use foo. Delete tests/a.test.js too.');
  assert.equal(there.bash('rm tests/a.test.js'), null, 'asked for by name in the prompt');
  const id = there.stop().reason.match(/c-[0-9a-f]{6}/)[0];
  const done = cli({ ...p, dir: wt }, ['ledger', 'resolve', id, '--layer', 'static', '--ref', 'rule:no-var', '--lesson', 'no foo']);
  assert.equal(done.code, 0, done.err);
  assert.doesNotMatch(JSON.stringify(there.stop()), /open corrections/);
  there.say('/potato off');
  assert.equal(main.edit('src/a.js', 'var a = 1;\n'), null, 'off in one is off in the other');

  const top = project(Object.fromEntries(Object.entries({ ...FILES, '.potato/config.json': JSON.stringify(CFG) }).map(([k, v]) => [`pkg/${k}`, v])));
  const over = path.join(`${top.dir}-wt`, 'pkg');
  sh(top.dir, 'git', ['worktree', 'add', '-q', '--detach', `${top.dir}-wt`]);
  write(over, { 'src/a.js': 'var a = 1;\n' });
  const r = hook(top, 'potato-gate.js', { cwd: `${top.dir}-wt` }, { CLAUDE_PROJECT_DIR: path.join(top.dir, 'pkg') });
  assert.match(r.json.systemMessage, /this session moved to .*pkg, .*src\/a\.js/);
});

test('worktree: a subagent in its own worktree is checked there and does not move the session', () => {
  const p = repo();
  const wt = p.worktree(`${p.dir}-wt`);
  p.at(p.dir).start();
  assert.match(p.at(wt).edit('src/a.js', 'var a = "BAD";\n', { agent_id: 'a1' }).reason, /\[no-var\]/);
  assert.equal(p.at(p.dir).stop(), null, 'half-finished work of a subagent does not hold the main agent');
});

test('worktree: a loop goes on, and ends with its session, while its agent is in another worktree', () => {
  const p = repo();
  const wt = p.worktree(`${p.dir}-wt`);
  p.at(p.dir).start();
  p.at(p.dir).say('/potato loop-fragile');
  assert.match(p.at(wt).stop().reason, /potato loop: the research phase is not done/);
  hook(p, 'potato-end.js', { cwd: wt, reason: 'exit' }, { CLAUDE_PROJECT_DIR: p.dir });
  assert.match(p.at(p.dir).say('/potato loop status').reason, /not running/);
});

test('worktree: the state of one that is gone is still deleted when it is old', () => {
  const p = repo();
  const wt = p.worktree(`${p.dir}-wt`);
  p.at(p.dir).start();
  p.at(wt).bash('ls');
  const kept = path.join(p.state, 'worktrees', fs.readdirSync(path.join(p.state, 'worktrees'))[0], 'sessions', 's1.json');
  const old = new Date(Date.now() - 15 * 86400000);
  fs.utimesSync(kept, old, old);
  sh(p.dir, 'git', ['worktree', 'remove', '--force', wt]);
  p.at(p.dir).start();
  assert.equal(fs.existsSync(kept), false);
});
