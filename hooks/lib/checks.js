'use strict';
// Run checks. Success is silent; failure output is trimmed for a context window and kept in full on disk.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { stateDir } = require('./runtime');
const { matchGlob } = require('./rules');
const { q } = require('./detect');
const { signature } = require('./failures');
const { killTree, TIMED_OUT } = require('./tree');

const ENV = { CI: '1', NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb' };

const ANSI = new RegExp(String.fromCharCode(27) + '\\[[0-9;?]*[A-Za-z]', 'g');

function stripAnsi(s) {
  return s.replace(ANSI, '');
}

function trim(text, max, logPath) {
  const t = stripAnsi(text).replace(/\r/g, '').trim();
  if (t.length <= max) return t;
  const head = Math.floor(max * 0.35);
  const tail = max - head;
  return `${t.slice(0, head)}\n… [${t.length - max} chars omitted; full log: ${logPath}] …\n${t.slice(-tail)}`;
}

function logFile(root, rawName) {
  const name = String(rawName || 'check');
  const dir = path.join(stateDir(root), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name.replace(/[^A-Za-z0-9_.-]+/g, '_') + '.log');
}

function runCheck(root, check, opts) {
  const o = opts || {};
  const timeoutMs = Math.max(1000, Math.min((check.timeout || o.timeout || 300) * 1000, o.budgetMs || Infinity));
  const started = Date.now();
  const posix = process.platform !== 'win32';
  // On Windows a small runner keeps the time, because it can still end the whole tree; see tree.js.
  const [file, args] = posix ? [check.run, []] : [process.execPath, [path.join(__dirname, 'tree.js'), String(timeoutMs), check.run]];
  const r = spawnSync(file, args, {
    cwd: path.join(root, check.cwd || '.'),
    shell: posix,
    detached: posix, // its own process group, so a timeout can take the test runner down with the shell
    encoding: 'utf8',
    env: { ...process.env, ...ENV },
    timeout: posix ? timeoutMs : timeoutMs + 5000, // behind the runner's own
    killSignal: 'SIGKILL',
    maxBuffer: 64 * 1024 * 1024,
  });
  const ms = Date.now() - started;
  const timedOut = r.error ? r.error.code === 'ETIMEDOUT' : !posix && r.status === TIMED_OUT && ms >= timeoutMs;
  if (timedOut && posix && r.pid) killTree(r.pid);
  const okExit = check.okExit || [0];
  const ok = !timedOut && !r.error && okExit.includes(r.status);
  const res = { name: check.name, kind: check.kind, run: check.run, ok, ms, timedOut, code: r.status };
  if (!ok) {
    let full = `${r.stdout || ''}\n${r.stderr || ''}`;
    if (timedOut) full += `\n[potato] timed out after ${Math.round(timeoutMs / 1000)}s`;
    else if (r.error) full += `\n[potato] could not run: ${r.error.message}`;
    res.log = logFile(root, check.name);
    fs.writeFileSync(res.log, full);
    res.sig = signature(full);
    res.output = trim(full, o.outputChars || 3000, res.log) || `(no output, exit ${r.status})`;
  }
  return res;
}

function ext(file) {
  return path.extname(file).toLowerCase();
}

// Fast per-file sensors for one edited file. rel is posix-relative to root.
function runOnEdit(root, rel, sensors, opts) {
  const o = opts || {};
  const failures = [];
  for (const s of sensors) {
    const cwd = s.cwd || '.';
    const inside = cwd === '.' ? rel : rel.startsWith(cwd + '/') ? rel.slice(cwd.length + 1) : null;
    if (inside === null) continue;
    let r;
    if (s.argv) {
      if (!s.exts.includes(ext(rel))) continue;
      const target = s.pkgDir ? './' + (path.posix.dirname(inside) === '.' ? '' : path.posix.dirname(inside)) : inside;
      // Windows package shims are .cmd files, which only run through a shell.
      const win = process.platform === 'win32';
      r = spawnSync(win ? s.argv.concat(target).map((a) => `"${a}"`).join(' ') : s.argv[0], win ? [] : s.argv.slice(1).concat(target), {
        cwd: path.join(root, cwd),
        shell: win,
        encoding: 'utf8',
        env: { ...process.env, ...ENV },
        timeout: (o.timeout || 20) * 1000,
        killSignal: 'SIGKILL',
      });
    } else {
      if (s.glob && !matchGlob(rel, s.glob)) continue;
      r = spawnSync(String(s.run).split('{file}').join(q(inside)), {
        cwd: path.join(root, cwd),
        shell: true,
        encoding: 'utf8',
        env: { ...process.env, ...ENV },
        timeout: (o.timeout || 20) * 1000,
        killSignal: 'SIGKILL',
      });
    }
    // A sensor that cannot run or times out says nothing: the Stop gate is the backstop.
    if (r.error || r.status === 0 || r.status === null) continue;
    const text = stripAnsi(`${r.stdout || ''}\n${r.stderr || ''}`).trim();
    failures.push({ name: s.name, output: text.length > 2000 ? text.slice(0, 2000) + '\n… (truncated)' : text });
  }
  return failures;
}

module.exports = { runCheck, runOnEdit, trim, stripAnsi };
