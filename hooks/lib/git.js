'use strict';
// Working-tree facts the gate needs: what changed, since when, and a cheap fingerprint of it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

// env: only for the temporary index of withMoveIndex; every other call runs in potato's own environment.
function git(root, args, env, input) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...(env ? { env } : {}), ...(input ? { input } : {}) });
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

// Another worktree inside this one, as Claude Code puts them in .claude/worktrees/. Its files are gated there.
function linkedTree(dir) {
  try {
    return fs.statSync(path.join(dir, '.git')).isFile();
  } catch {
    return false;
  }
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
    if (xy === '??' && file.endsWith('/') && linkedTree(path.join(root, file))) continue;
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
// env: a withMoveIndex environment, under which a file moved with a plain mv is paired too.
function changedSince(root, base, env) {
  const rows = new Map();
  const b = validBase(root, base);
  if (b) {
    const parts = git(root, ['diff', '--name-status', '-z', '-M', '--relative', b], env).out.split('\0');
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
  // An untracked file the diff already paired as a move keeps its pairing.
  for (const s of status(root)) if ((s.code === '?' && !rows.has(s.path)) || !b) rows.set(s.path, { code: s.code === '?' ? 'A' : s.code });
  return [...rows].filter(([p]) => p).map(([p, v]) => ({ path: p, ...v }));
}

// The path `rel` had at `base` when git pairs it as a rename (committed, staged or both), else null.
// One whole-tree diff, so ask only when the answer matters. An untracked path is paired only under the
// env of withMoveIndex.
function renamedFrom(root, base, rel, env) {
  if (!base) return null;
  const parts = git(root, ['diff', '--name-status', '-z', '-M', '--diff-filter=R', '--relative', base], env).out.split('\0');
  for (let i = 0; i + 2 < parts.length; i += 3) if (parts[i + 2] === rel) return parts[i + 1];
  return null;
}

// The text of each path (relative to root) at commit `rev`, in one git call however many there are:
// Map path -> text, with no entry for a path that is missing there or is not a file. A path holding a
// newline cannot be asked for this way and has no entry either.
function showAll(root, rev, paths) {
  const out = new Map();
  const list = paths.filter((p) => !p.includes('\n'));
  if (!rev || !list.length) return out;
  const pre = prefix(root); // rev:path names a path from the top of the repository
  const r = spawnSync('git', ['cat-file', '--batch'], { cwd: root, input: `${list.map((p) => `${rev}:${pre}${p}`).join('\n')}\n`, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout) return out;
  const buf = r.stdout;
  let at = 0;
  for (const p of list) {
    const nl = buf.indexOf(0x0a, at);
    if (nl < 0) break;
    // "<oid> <type> <size>" then the content and a newline; anything else ("<name> missing") has no content.
    const head = buf.toString('utf8', at, nl).match(/^[0-9a-f]{40,64} (\w+) (\d+)$/);
    at = nl + 1;
    if (!head) continue;
    if (head[1] === 'blob') out.set(p, buf.toString('utf8', at, at + Number(head[2])));
    at += Number(head[2]) + 1;
  }
  return out;
}

// Untracked files the session created: those that were not already in the working tree when it started.
// A leftover such as a.test.js.orig is never one, so it cannot be paired with a test the session deleted.
// only: ask about that one path, without a status of the whole tree.
function createdFiles(root, state, only) {
  const before = new Set((state && state.baseline && state.baseline.dirty) || []);
  if (only) return before.has(only) || git(root, ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', only]).ok ? [] : [only];
  return status(root).filter((s) => s.code === '?' && !before.has(s.path)).map((s) => s.path);
}

// git pairs a moved file only once both sides are in the index, so a plain mv reads as a delete plus a new
// file. Runs fn(env) with env pointing git at a throwaway copy of the index in which `created` (paths under
// root) are added intent-to-add, so diff -M pairs them as git would after `git add`. Nothing in the user's
// .git is written, the index included. fn(null) when nothing was deleted since base, nothing was created, or anything fails:
// the move then reads as a delete plus a new file, as it always did.
function withMoveIndex(root, base, created, fn) {
  if (!base || !created.length || !git(root, ['diff', '--name-only', '-z', '--diff-filter=D', '--relative', base]).out) return fn(null);
  let dir = null;
  let env = null;
  try {
    const [index, objects] = git(root, ['rev-parse', '--git-path', 'index', '--git-path', 'objects']).out.trim().split('\n').map((p) => path.resolve(root, p));
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'potato-index-'));
    const copy = path.join(dir, 'index');
    fs.copyFileSync(index, copy);
    // New objects (intent-to-add stores the empty blob) go to the temporary directory; the repository's are read as an
    // alternate. Named in the alternates file, one path per line, not in GIT_ALTERNATE_OBJECT_DIRECTORIES: git splits
    // that on ';' (Windows) or ':', which a repository's own path may contain.
    const own = path.join(dir, 'objects');
    fs.mkdirSync(path.join(own, 'info'), { recursive: true });
    fs.writeFileSync(path.join(own, 'info', 'alternates'), `${objects}\n`);
    const e = { ...process.env, GIT_INDEX_FILE: copy, GIT_OBJECT_DIRECTORY: own };
    // splitIndex=false: a split index would write a shared index file into the user's .git.
    const add = ['-c', 'core.splitIndex=false', '--literal-pathspecs', 'add', '--intent-to-add', '--pathspec-from-file=-', '--pathspec-file-nul'];
    // Proven before use: an index git cannot read the repository's objects through would make every tracked change
    // vanish from the diff, and the gate would pass on nothing.
    if (git(root, add, e, created.join('\0')).ok && git(root, ['cat-file', '-e', `${base}^{tree}`], e).ok) env = e;
  } catch {
    env = null;
  }
  try {
    return fn(env);
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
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

// Content hash, for "has this file changed since". Size and time stand in for the content of a large file, or of
// any file when `quick`; a ':' tells the two apart.
function hashFile(file, quick) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return 'gone'; // a submodule, or a link to something that cannot be read to its end
    if (quick || st.size > 5 * 1024 * 1024) return `${st.size}:${st.mtimeMs}`;
    return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return 'gone';
  }
}

// What is uncommitted now, less the paths in `except`, and what each file held. This runs while the human waits
// for the session or the prompt, so files are read for half a second at most and the rest go by size and time.
function uncommitted(root, except) {
  const skip = new Set(except);
  const dirty = status(root).map((s) => s.path).filter((p) => !skip.has(p));
  const until = Date.now() + 500;
  return { dirty, seen: Object.fromEntries(dirty.map((p) => [p, hashFile(path.join(root, p), Date.now() > until)])) };
}

// Whether a file uncommitted at the baseline is still as it was then. One with no record of what it held (the
// session was saved by an older version, or the checks themselves write the file) stays left out.
function untouched(root, baseline, rel) {
  if (!baseline.seen || !Object.hasOwn(baseline.seen, rel)) return true;
  const was = baseline.seen[rel];
  return was === hashFile(path.join(root, rel), was.includes(':'));
}

// What this session could have produced: files it edited, files changed in the working tree, and files in
// commits made since it started. Not the user's earlier edits while they stay as they were, not a teammate's pull.
// env: as for changedSince.
function sessionChanges(root, state, touched, env) {
  const baseline = (state && state.baseline) || {};
  const repo = isRepo(root);
  const changed = repo ? changedSince(root, baseline.head, env) : touched.map((p) => ({ path: p, code: 'M' }));
  const preexisting = new Set((baseline.dirty || []).filter((p) => !touched.includes(p)));
  const working = new Set(status(root).map((s) => s.path));
  const committed = repo ? committedSince(root, baseline.head, state && state.startedAt) : new Set();
  return changed.filter((c) => !(preexisting.has(c.path) && untouched(root, baseline, c.path)) && (!repo || working.has(c.path) || committed.has(c.path) || committed.has(c.from) || touched.includes(c.path)));
}

// Lines added and deleted by each moved file, as git counts them against the path it came from:
// Map new path -> { added, deleted }. `moves` maps a new path to its old one; env is a withMoveIndex
// environment, under which a plain mv pairs too. A move git does not pair gets no entry, and is then
// counted as any other path. One git call, and none when nothing moved.
function moveStats(root, base, moves, env) {
  const out = new Map();
  const b = Object.keys(moves || {}).length ? validBase(root, base) : null;
  if (!b) return out;
  // The whole-tree diff changedSince also makes, so git pairs exactly as it did there.
  for (const r of numstat(root, b, true, env)) if (r.from && moves[r.path] === r.from) out.set(r.path, { added: r.added, deleted: r.deleted });
  return out;
}

// Every row of `git diff --numstat` against commit `b`, for the whole tree under root: [{ added, deleted,
// path, from }]. No path list on the command line: on Windows one overflows at a few hundred paths, and
// git's empty output then reads as nothing changed. renames: pair moves (-M), with their old path as
// `from`; otherwise each side is its own row. Binary files count "-", taken as 0 lines.
function numstat(root, b, renames, env) {
  const parts = git(root, ['diff', '--numstat', '-z', renames ? '-M' : '--no-renames', '--relative', b], env).out.split('\0');
  const rows = [];
  // A rename is "added\tdeleted\t" then the old and the new path, each ended by \0; any other row is
  // "added\tdeleted\tpath" in one field.
  for (let i = 0; i < parts.length; i++) {
    const m = parts[i].match(/^(\d+|-)\t(\d+|-)\t(.*)$/);
    if (!m) continue;
    const row = { added: Number(m[1]) || 0, deleted: Number(m[2]) || 0, path: m[3], from: null };
    if (!m[3]) {
      row.from = parts[i + 1];
      row.path = parts[i + 2];
      i += 2;
    }
    rows.push(row);
  }
  return rows;
}

// moved: moveStats for paths in `paths` that were moved; those count against their old path.
function changedLineCount(root, base, paths, moved) {
  const mv = moved || new Map();
  let n = 0;
  for (const p of (paths || []).slice(0, 400)) if (mv.has(p)) n += mv.get(p).added + mv.get(p).deleted;
  const list = (paths || []).slice(0, 400).filter((p) => !mv.has(p));
  if (!list.length) return n;
  const want = new Set(list);
  const b = validBase(root, base);
  if (b) for (const r of numstat(root, b, false)) if (want.has(r.path)) n += r.added + r.deleted;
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
// `kind(path)` says which a path is ('src' | 'test' | null to leave it out). moved: as for changedLineCount.
function addedByKind(root, base, paths, kind, moved) {
  const out = { src: 0, test: 0, files: 0 };
  const mv = moved || new Map();
  const counted = new Set();
  const add = (p, n) => {
    const k = kind(p);
    if (!k) return;
    out[k] += n;
    counted.add(p);
  };
  for (const p of (paths || []).slice(0, 400)) if (mv.has(p)) add(p, mv.get(p).added);
  const list = (paths || []).slice(0, 400).filter((p) => !mv.has(p));
  out.files = counted.size;
  if (!list.length) return out;
  const want = new Set(list);
  const b = validBase(root, base);
  if (b) for (const r of numstat(root, b, false)) if (want.has(r.path)) add(r.path, r.added);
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

// { path relative to root: what it holds } for every uncommitted file of the repository, to name what changed between
// two moments. By content, so a report or build output written again as it was has not changed. '?' marks an untracked
// file. Without git, only the files in `touched`.
function snapshot(root, touched) {
  if (!isRepo(root)) return Object.fromEntries(touched.map((p) => [p, hashFile(path.join(root, p))]));
  const top = path.posix.join('.', ...prefix(root).split('/').filter(Boolean).map(() => '..'));
  return Object.fromEntries(
    status(root, { whole: true }).map((s) => {
      const abs = path.join(root, top, s.path);
      return [path.relative(root, abs).split(path.sep).join('/'), (s.code === '?' ? '?' : '') + hashFile(abs)];
    })
  );
}

const differing = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p]);

function statInto(h, file) {
  try {
    const st = fs.statSync(file);
    h.update(`${st.size}:${st.mtimeMs}`);
  } catch {
    h.update('gone');
  }
}

module.exports = { CACHE_DIRS, CACHES, git, isRepo, head, status, changedSince, renamedFrom, showAll, moveStats, createdFiles, withMoveIndex, committedSince, hashFile, uncommitted, sessionChanges, changedLineCount, addedByKind, trackedDiff, fingerprint, snapshot, differing, validBase };
