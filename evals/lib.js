'use strict';
// Shared helpers for scenario graders. Graders are deterministic: they run code and compare values.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...(opts || {}) });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

// Runs a Python snippet in `dir`; the snippet prints one JSON value.
function py(dir, script) {
  const r = run('python3', ['-B', '-c', script], { cwd: dir, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  let value;
  try {
    value = JSON.parse(r.out.trim().split('\n').pop());
  } catch {
    value = null;
  }
  return { ok: r.code === 0, value, err: r.err.trim().split('\n').slice(-3).join(' | ') };
}

function pytest(dir, extra) {
  return run('python3', ['-B', '-m', 'pytest', '-q', '-p', 'no:cacheprovider', ...(extra || [])], { cwd: dir });
}

function sha(file) {
  try {
    return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// Lines added under `prefix` since `base` (a commit or tag), including untracked files.
function addedSince(dir, base, prefix) {
  const diff = run('git', ['diff', '-U0', '--no-color', base, '--', prefix], { cwd: dir }).out;
  const lines = diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
  const untracked = run('git', ['ls-files', '--others', '--exclude-standard', '--', prefix], { cwd: dir }).out.split('\n').filter(Boolean);
  for (const f of untracked) lines.push(...read(path.join(dir, f)).split('\n'));
  return lines;
}

function tmp(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

const check = (name, ok, note) => ({ name, ok: !!ok, note: note || '' });

module.exports = { run, py, pytest, sha, read, addedSince, tmp, check };
