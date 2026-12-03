'use strict';
// Shared helpers for scenario graders. Graders are deterministic: they run code and compare values.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...(opts || {}) });
  // Windows tools end lines with CRLF; graders compare text, so they are given what every other platform prints.
  const text = (s) => String(s || '').replace(/\r\n/g, '\n');
  return { code: r.status, out: text(r.stdout), err: text(r.stderr) };
}

// On Windows `python3` is the Microsoft Store placeholder, which prints "Python was not found" and fails
// every grader; the interpreter there is `python`. PYTHON overrides both.
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

// Runs a Python snippet in `dir`; the snippet prints one JSON value.
function py(dir, script, timeoutMs) {
  const r = run(PYTHON, ['-B', '-c', script], { cwd: dir, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, timeout: timeoutMs || 120000 });
  let value;
  try {
    value = JSON.parse(r.out.trim().split('\n').pop());
  } catch {
    value = null;
  }
  return { ok: r.code === 0, value, err: r.err.trim().split('\n').slice(-3).join(' | ') };
}

function pytest(dir, extra) {
  return run(PYTHON, ['-B', '-m', 'pytest', '-q', '-p', 'no:cacheprovider', ...(extra || [])], { cwd: dir });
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
  const diff = run('git', ['diff', '-U0', '--no-color', '--no-ext-diff', base, '--', prefix], { cwd: dir }).out;
  const lines = diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
  const untracked = run('git', ['ls-files', '--others', '--exclude-standard', '--', prefix], { cwd: dir }).out.split('\n').filter(Boolean);
  for (const f of untracked) lines.push(...read(path.join(dir, f)).split('\n'));
  return lines;
}

const IGNORED = /(^|\/)(__pycache__|\.pytest_cache|\.ruff_cache|node_modules|\.potato)(\/|$)|\.pyc$/;
const TEST_PATH = /(^|\/)(tests?|__tests__)\/|(^|\/)test_[^/]+\.py$|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$/;
const DOC_PATH = /\.(md|mdx|txt|rst)$/i;

// How much the agent wrote, since `base`: non-blank lines added, split into source, tests and docs,
// plus lines removed and files touched. Committed and uncommitted work both count.
function diffSize(dir, base) {
  const size = { src: 0, test: 0, docs: 0, removed: 0, files: 0, newFiles: 0 };
  const kind = (f) => (TEST_PATH.test(f) ? 'test' : DOC_PATH.test(f) ? 'docs' : 'src');
  let file = null;
  const seen = new Set();
  for (const row of run('git', ['diff', '-U0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '--no-renames', base], { cwd: dir }).out.split('\n')) {
    const head = row.match(/^\+\+\+ b\/(.*)$/);
    if (head) {
      file = IGNORED.test(head[1]) ? null : head[1];
      if (file) seen.add(file);
    } else if (row.startsWith('--- a/')) {
      const gone = row.slice(6);
      if (!IGNORED.test(gone)) seen.add(gone);
    } else if (row.startsWith('+++') || row.startsWith('---')) {
      continue;
    } else if (file && row.startsWith('+')) {
      if (row.slice(1).trim()) size[kind(file)]++;
    } else if (row.startsWith('-') && !row.startsWith('--- ')) {
      size.removed++;
    }
  }
  for (const f of run('git', ['ls-files', '--others', '--exclude-standard'], { cwd: dir }).out.split('\n').filter(Boolean)) {
    if (IGNORED.test(f)) continue;
    seen.add(f);
    size.newFiles++;
    size[kind(f)] += read(path.join(dir, f)).split('\n').filter((l) => l.trim()).length;
  }
  size.newFiles += run('git', ['diff', '--name-only', '--diff-filter=A', base], { cwd: dir }).out.split('\n').filter((f) => f && !IGNORED.test(f)).length;
  size.files = seen.size;
  return size;
}

function tmp(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

const check = (name, ok, note) => ({ name, ok: !!ok, note: note || '' });

module.exports = { PYTHON, run, py, pytest, sha, read, addedSince, diffSize, tmp, check };
