'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function sh(cwd, cmd, args) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

// A throwaway git repo with one commit, plus an isolated state dir.
function project(files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'potato-')));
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
  return { ...e, POTATO_STATE_DIR: p.state, ...(extra || {}) };
}

function hook(p, script, input, extraEnv) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', script)], {
    cwd: p.dir,
    input: JSON.stringify({ session_id: p.sid, cwd: p.dir, ...input }),
    encoding: 'utf8',
    env: env(p, extraEnv),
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
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'potato'), ...args], { cwd: p.dir, encoding: 'utf8', env: env(p, extraEnv) });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const start = (p, extra) => hook(p, 'potato-activate.js', { hook_event_name: 'SessionStart', source: 'startup' }, extra);
const config = (p, cfg) => write(p.dir, { '.potato/config.json': JSON.stringify(cfg) });
const PASS = `node -e "process.exit(0)"`;
const FAIL = `node -e "console.error('boom: expected 1 got 2'); process.exit(1)"`;

module.exports = { ROOT, project, write, hook, cli, start, config, sh, PASS, FAIL };
