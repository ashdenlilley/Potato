'use strict';
// Working-tree facts the gate needs: what changed, since when, and a cheap fingerprint of it.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || '' };
}

function isRepo(root) {
  return git(root, ['rev-parse', '--is-inside-work-tree']).ok;
}

function head(root) {
  const r = git(root, ['rev-parse', '--verify', '-q', 'HEAD']);
  return r.ok ? r.out.trim() : null;
}

// [{ code: 'M'|'A'|'D'|'R'|'?', path }] for the working tree vs HEAD.
function status(root) {
  const r = git(root, ['status', '--porcelain=v1', '-z', '-uall']);
  if (!r.ok) return [];
  const parts = r.out.split('\0');
  const rows = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.length < 4) continue;
    const xy = p.slice(0, 2);
    const file = p.slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') i++;
    let code = 'M';
    if (xy === '??') code = '?';
    else if (xy.includes('D')) code = 'D';
    else if (xy.includes('A')) code = 'A';
    else if (xy.includes('R')) code = 'R';
    rows.push({ code, path: file });
  }
  return rows;
}

function validBase(root, base) {
  return base && git(root, ['cat-file', '-e', `${base}^{commit}`]).ok ? base : head(root);
}

// Everything that differs from `base` (a commit), committed or not, plus untracked files.
function changedSince(root, base) {
  const rows = new Map();
  const b = validBase(root, base);
  if (b) {
    const r = git(root, ['diff', '--name-status', '-z', '--no-renames', b]);
    const parts = r.out.split('\0');
    for (let i = 0; i + 1 < parts.length; i += 2) rows.set(parts[i + 1], parts[i][0]);
  }
  for (const s of status(root)) if (s.code === '?' || !b) rows.set(s.path, s.code === '?' ? 'A' : s.code);
  return [...rows].map(([p, code]) => ({ path: p, code }));
}

function changedLineCount(root, base) {
  let n = 0;
  const b = validBase(root, base);
  if (b) {
    for (const row of git(root, ['diff', '--numstat', b]).out.split('\n')) {
      const m = row.match(/^(\d+)\t(\d+)\t/);
      if (m) n += Number(m[1]) + Number(m[2]);
    }
  }
  for (const s of status(root)) {
    if (s.code !== '?') continue;
    try {
      const buf = fs.readFileSync(path.join(root, s.path));
      if (buf.length < 1024 * 1024 && !buf.subarray(0, 8000).includes(0)) n += buf.toString('utf8').split('\n').length;
    } catch {
      // Unreadable untracked file: skip.
    }
  }
  return n;
}

// Changes whenever the tree's content changes. Untracked files contribute size + mtime.
function fingerprint(root, touched) {
  const h = crypto.createHash('sha1');
  if (isRepo(root)) {
    h.update(head(root) || 'no-head');
    h.update(git(root, ['diff', '--no-ext-diff', 'HEAD']).out);
    for (const s of status(root)) {
      h.update(`${s.code} ${s.path}`);
      if (s.code === '?') statInto(h, path.join(root, s.path));
    }
  } else {
    for (const rel of [...(touched || [])].sort()) {
      h.update(rel);
      statInto(h, path.join(root, rel));
    }
  }
  return h.digest('hex');
}

function statInto(h, file) {
  try {
    const st = fs.statSync(file);
    h.update(`${st.size}:${st.mtimeMs}`);
  } catch {
    h.update('gone');
  }
}

module.exports = { git, isRepo, head, status, changedSince, changedLineCount, fingerprint, validBase };
