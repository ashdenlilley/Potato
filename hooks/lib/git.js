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

// Directories tools fill as a side effect of running. Never the agent's work, even when a repository forgets to ignore them.
const CACHE_DIRS = ['__pycache__', '.pytest_cache', '.ruff_cache', '.mypy_cache', '.tox', '.venv', 'node_modules', '.next', '.turbo'];
const CACHES = new RegExp(`(^|/)(${CACHE_DIRS.map((d) => d.replace(/\./g, '\\.')).join('|')})(/|$)`);

// Where root sits under the top of its repository ('' at the top, 'pkg/' below it). A hook's root does not
// move while it runs, so it is asked once per root.
const prefixes = new Map();
function prefix(root) {
  if (!prefixes.has(root)) prefixes.set(root, git(root, ['rev-parse', '--show-prefix']).out.trim());
  return prefixes.get(root);
}

// [{ code: 'M'|'A'|'D'|'R'|'?', path }] for the working tree vs HEAD, relative to root and only under it,
// like every path potato handles. git prints status from the top of the repository, which differs when
// root is a subdirectory. opts.whole: the whole repository, paths from its top (what a commit would take).
function status(root, opts) {
  const r = git(root, ['status', '--porcelain=v1', '-z', '-uall']);
  if (!r.ok) return [];
  const pre = opts && opts.whole ? '' : prefix(root);
  const parts = r.out.split('\0');
  const rows = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.length < 4) continue;
    const xy = p.slice(0, 2);
    let file = p.slice(3);
    const from = xy[0] === 'R' || xy[0] === 'C' ? parts[++i] : null;
    if (pre) {
      if (!file.startsWith(pre)) {
        // Moved out from under root: seen from here, the file is gone.
        const gone = xy[0] === 'R' && from && from.startsWith(pre) ? from.slice(pre.length) : null;
        if (gone && !CACHES.test(gone)) rows.push({ code: 'D', path: gone });
        continue;
      }
      file = file.slice(pre.length);
    }
    if (CACHES.test(file)) continue;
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
// --relative here and below: paths relative to root, leaving out what lies outside it.
// Renames are followed, so a moved file is { code: 'R', path: new, from: old }, not a delete plus an add.
function changedSince(root, base) {
  const rows = new Map();
  const b = validBase(root, base);
  if (b) {
    const parts = git(root, ['diff', '--name-status', '-z', '-M', '--relative', b]).out.split('\0');
    for (let i = 0; i + 1 < parts.length; ) {
      const code = parts[i][0];
      if (code === 'R' || code === 'C') {
        rows.set(parts[i + 2], { code: code === 'R' ? 'R' : 'A', from: code === 'R' ? parts[i + 1] : undefined });
        i += 3;
      } else {
        rows.set(parts[i + 1], { code });
        i += 2;
      }
    }
  }
  for (const s of status(root)) if (s.code === '?' || !b) rows.set(s.path, { code: s.code === '?' ? 'A' : s.code });
  return [...rows].filter(([p]) => p).map(([p, v]) => ({ path: p, ...v }));
}

// The path `rel` had at `base` when git pairs it as a rename (committed, staged or both), else null.
// One whole-tree diff, so ask only when the answer matters. An untracked path is never paired.
function renamedFrom(root, base, rel) {
  if (!base) return null;
  const parts = git(root, ['diff', '--name-status', '-z', '-M', '--diff-filter=R', '--relative', base]).out.split('\0');
  for (let i = 0; i + 2 < parts.length; i += 3) if (parts[i + 2] === rel) return parts[i + 1];
  return null;
}

// Paths touched by commits made since `sinceIso` on top of `base`. Commits that arrived by pull or
// merge carry older dates, so a teammate's work is not attributed to this session.
function committedSince(root, base, sinceIso) {
  const b = validBase(root, base);
  if (!b || b === head(root)) return new Set();
  const args = ['log', '--no-merges', '--no-show-signature', '--format=', '--name-only', '-z', '--relative'];
  if (sinceIso) args.push(`--since=${sinceIso}`);
  const r = git(root, args.concat(`${b}..HEAD`));
  return new Set(r.out.split(/[\0\n]/).filter(Boolean));
}

// What this session could have produced: files it edited, files changed in the working tree, and files in
// commits made since it started. Not the user's earlier edits, not a teammate's pull.
function sessionChanges(root, state, touched) {
  const baseline = (state && state.baseline) || {};
  const repo = isRepo(root);
  const changed = repo ? changedSince(root, baseline.head) : touched.map((p) => ({ path: p, code: 'M' }));
  const preexisting = new Set((baseline.dirty || []).filter((p) => !touched.includes(p)));
  const working = new Set(status(root).map((s) => s.path));
  const committed = repo ? committedSince(root, baseline.head, state && state.startedAt) : new Set();
  return changed.filter((c) => !preexisting.has(c.path) && (!repo || working.has(c.path) || committed.has(c.path) || committed.has(c.from) || touched.includes(c.path)));
}

function changedLineCount(root, base, paths) {
  const list = (paths || []).slice(0, 400);
  if (!list.length) return 0;
  let n = 0;
  const b = validBase(root, base);
  if (b) {
    for (const row of git(root, ['diff', '--numstat', b, '--', ...list]).out.split('\n')) {
      const m = row.match(/^(\d+)\t(\d+)\t/);
      if (m) n += Number(m[1]) + Number(m[2]);
    }
  }
  const want = new Set(list);
  for (const s of status(root)) {
    if (s.code !== '?' || !want.has(s.path)) continue;
    try {
      const buf = fs.readFileSync(path.join(root, s.path));
      if (buf.length < 1024 * 1024 && !buf.subarray(0, 8000).includes(0)) n += buf.toString('utf8').split('\n').length;
    } catch {
      // Unreadable untracked file: skip.
    }
  }
  return n;
}

// How much was written since `base`, for the human: lines added to source and to tests, and files touched.
// `kind(path)` says which a path is ('src' | 'test' | null to leave it out).
function addedByKind(root, base, paths, kind) {
  const out = { src: 0, test: 0, files: 0 };
  const list = (paths || []).slice(0, 400);
  if (!list.length) return out;
  const want = new Set(list);
  const counted = new Set();
  const add = (p, n) => {
    const k = kind(p);
    if (!k) return;
    out[k] += n;
    counted.add(p);
  };
  const b = validBase(root, base);
  if (b) {
    for (const row of git(root, ['diff', '--numstat', '--no-renames', '--relative', b, '--', ...list]).out.split('\n')) {
      const m = row.match(/^(\d+)\t\d+\t(.+)$/);
      if (m) add(m[2], Number(m[1]));
    }
  }
  for (const s of status(root)) {
    if (s.code !== '?' || !want.has(s.path)) continue;
    try {
      const buf = fs.readFileSync(path.join(root, s.path));
      if (buf.length < 1024 * 1024 && !buf.subarray(0, 8000).includes(0)) add(s.path, buf.toString('utf8').split('\n').filter((l) => l.trim()).length);
    } catch {
      // Unreadable untracked file: skip.
    }
  }
  out.files = counted.size;
  return out;
}

// Every uncommitted change to tracked files, across the whole repository whatever diff.relative says:
// a check run from root can read files outside it.
function trackedDiff(root) {
  return git(root, ['-c', 'diff.relative=false', 'diff', '--no-ext-diff', 'HEAD']).out;
}

// Changes whenever the tree's content changes. Untracked files contribute size + mtime;
// before the first commit there is no HEAD to diff against, so every file does.
function fingerprint(root, touched) {
  const h = crypto.createHash('sha1');
  if (isRepo(root)) {
    const at = head(root);
    h.update(at || 'no-head');
    if (at) h.update(trackedDiff(root));
    // The whole repository, like the diff above: a check run from root can read files outside it.
    const top = path.resolve(root, ...prefix(root).split('/').filter(Boolean).map(() => '..'));
    for (const s of status(root, { whole: true })) {
      h.update(`${s.code} ${s.path}`);
      if (s.code === '?' || !at) statInto(h, path.join(top, s.path));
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

module.exports = { CACHE_DIRS, CACHES, git, isRepo, head, status, changedSince, renamedFrom, committedSince, sessionChanges, changedLineCount, addedByKind, trackedDiff, fingerprint, validBase };
