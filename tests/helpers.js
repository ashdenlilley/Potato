'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

// Adds git settings ({ key: value } or [[key, value], ...]) to an environment, after any it already
// carries (GIT_CONFIG_COUNT, _KEY_n, _VALUE_n).
function gitConfig(env, settings) {
  const out = { ...env };
  let n = Number(out.GIT_CONFIG_COUNT) || 0;
  for (const [key, value] of Array.isArray(settings) ? settings : Object.entries(settings)) {
    if (typeof key !== 'string' || typeof value !== 'string') throw new Error(`git setting ${key}=${value}: key and value must both be given`);
    out[`GIT_CONFIG_KEY_${n}`] = key;
    out[`GIT_CONFIG_VALUE_${n}`] = value;
    n++;
  }
  out.GIT_CONFIG_COUNT = String(n);
  return out;
}

// Settings people keep in ~/.gitconfig that change what git prints. Every git call the tests make or
// cause runs under them, so code that parses git output assuming git's defaults fails here, not on a
// user's machine. Each one broke a parser once.
const HOSTILE_GIT = {
  'diff.mnemonicPrefix': 'true', // +++ w/path instead of +++ b/path
  'diff.relative': 'true', // diffs from a subdirectory leave out the rest of the repository
  'diff.external': 'echo', // a diff tool such as difftastic replaces the patch text
  'color.ui': 'always', // colour codes in output that is parsed
  'status.showUntrackedFiles': 'no', // git status leaves out new files unless asked with -uall
  'init.defaultBranch': 'trunk', // a branch is not always main or master
  'log.showSignature': 'true', // signature lines among a log's output, for signed commits
};
Object.assign(process.env, gitConfig(process.env, HOSTILE_GIT));
// The gate runs these tests from a hook, which inherits the user's own plugin options (Notion opt-in, page, token).
for (const k of Object.keys(process.env)) if (k.startsWith('CLAUDE_PLUGIN_OPTION_')) delete process.env[k];

function sh(cwd, cmd, args) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

// A throwaway git repo with one commit, plus an isolated state dir.
function project(files) {
  // .native: where the temp directory is spelled with a Windows short name (C:\Users\RUNNER~1), only it gives
  // the long name git and the tools a check runs resolve it to.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'potato-')));
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'potato-state-'));
  write(dir, { 'README.md': 'fixture\n', ...(files || {}) });
  sh(dir, 'git', ['init', '-q']);
  sh(dir, 'git', ['add', '-A']);
  sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init']);
  return { dir, state, sid: 's1' };
}

function write(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
  }
}

function env(p, extra) {
  // The developer's own settings are dropped; what a test sets on purpose is kept.
  const e = { ...process.env };
  delete e.CLAUDE_PROJECT_DIR;
  delete e.POTATO_MODE;
  // A test's own git settings are added after the hostile ones above, not put in their place.
  // Only the numbered entries move; GIT_CONFIG_GLOBAL and the like pass through as given.
  const rest = { ...(extra || {}) };
  const own = [];
  for (let i = 0; i < (Number(rest.GIT_CONFIG_COUNT) || 0); i++) own.push([rest[`GIT_CONFIG_KEY_${i}`], rest[`GIT_CONFIG_VALUE_${i}`]]);
  for (const k of Object.keys(rest)) if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(k)) delete rest[k];
  return gitConfig({ ...e, POTATO_STATE_DIR: p.state, ...rest }, own);
}

// A hook or command that never ends fails its test instead of hanging the whole run.
const HANG_MS = 300000;

function hook(p, script, input, extraEnv) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', script)], {
    cwd: p.dir,
    input: JSON.stringify({ session_id: p.sid, cwd: p.dir, ...input }),
    encoding: 'utf8',
    env: env(p, extraEnv),
    timeout: HANG_MS,
  });
  let json;
  try {
    json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch {
    json = { unparsed: r.stdout };
  }
  return { code: r.status, json, stderr: r.stderr };
}

function cli(p, args, extraEnv) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'potato.js'), ...args], { cwd: p.dir, encoding: 'utf8', env: env(p, extraEnv), timeout: HANG_MS });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const start = (p, extra) => hook(p, 'potato-activate.js', { hook_event_name: 'SessionStart', source: 'startup' }, extra);
// The test-first gate check is off in fixtures unless a test turns it on: most tests change a source file to
// exercise something else, and would otherwise all need a test file beside it.
const config = (p, cfg) => write(p.dir, { '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, ...cfg }) });
const PASS = `node -e "process.exit(0)"`;
const FAIL = `node -e "console.error('boom: expected 1 got 2'); process.exit(1)"`;

// A command whose child writes to a file ten times a second for as long as it lives (two minutes at most, so a
// failure leaves nothing behind for good).
const BEATS = {
  'slow.js': "require('child_process').spawn(process.execPath, ['beat.js'], { stdio: 'inherit' }); setTimeout(() => {}, 120000);",
  'beat.js': "setInterval(() => require('fs').appendFileSync('beats', '.'), 100); setTimeout(() => process.exit(), 120000);",
};

function assertBeatsStop(p) {
  const size = () => fs.statSync(path.join(p.dir, 'beats')).size; // throws if the child never started
  const until = Date.now() + 20000;
  for (let last = size(); ; ) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
    const now = size();
    if (now === last) return;
    assert.ok(Date.now() < until, 'the child is still running');
    last = now;
  }
}

module.exports = { ROOT, project, write, hook, cli, start, config, sh, gitConfig, PASS, FAIL, BEATS, assertBeatsStop };
