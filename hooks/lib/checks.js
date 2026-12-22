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

const WINDOWS = process.platform === 'win32';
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

// Runs a command and ends everything it started if it runs out of time or prints more than maxBuffer bytes.
// With args the command is started directly; without, or on Windows, it is a line for the shell.
function run(command, args, { cwd, timeoutMs, maxBuffer }) {
  const started = Date.now();
  // On Windows a small runner keeps both limits, because it can still end the whole tree; see tree.js.
  const [file, argv] = WINDOWS ? [process.execPath, [path.join(__dirname, 'tree.js'), String(timeoutMs), command, String(maxBuffer)]] : [command, args || []];
  const r = spawnSync(file, argv, {
    cwd,
    shell: !WINDOWS && !args,
    detached: !WINDOWS, // its own process group, so what the command started can be ended with it
    encoding: 'utf8',
    env: { ...process.env, ...ENV },
    timeout: WINDOWS ? timeoutMs + 5000 : timeoutMs, // behind the runner's own
    killSignal: 'SIGKILL',
    maxBuffer,
  });
  const ms = Date.now() - started;
  if (r.error && !WINDOWS && r.pid) killTree(r.pid);
  const timedOut = r.error ? r.error.code === 'ETIMEDOUT' : WINDOWS && r.status === TIMED_OUT && ms >= timeoutMs;
  return { ...r, ms, timedOut };
}

function runCheck(root, check, opts) {
  const o = opts || {};
  const timeoutMs = Math.max(1000, Math.min((check.timeout || o.timeout || 300) * 1000, o.budgetMs || Infinity));
  const r = run(check.run, null, { cwd: path.join(root, check.cwd || '.'), timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  const { ms, timedOut } = r;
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
  const limits = { timeoutMs: (o.timeout || 20) * 1000, maxBuffer: 1024 * 1024 };
  for (const s of sensors) {
    const cwd = s.cwd || '.';
    const inside = cwd === '.' ? rel : rel.startsWith(cwd + '/') ? rel.slice(cwd.length + 1) : null;
    if (inside === null) continue;
    const at = { cwd: path.join(root, cwd), ...limits };
    let r;
    if (s.argv) {
      if (!s.exts.includes(ext(rel))) continue;
      const target = s.pkgDir ? './' + (path.posix.dirname(inside) === '.' ? '' : path.posix.dirname(inside)) : inside;
      // Windows package shims are .cmd files, which only run through a shell.
      const words = s.argv.concat(target);
      r = WINDOWS ? run(words.map((a) => `"${a}"`).join(' '), null, at) : run(words[0], words.slice(1), at);
    } else {
      if (s.glob && !matchGlob(rel, s.glob)) continue;
      r = run(String(s.run).split('{file}').join(q(inside)), null, at);
    }
    // A sensor that cannot run or times out says nothing: the Stop gate is the backstop.
    if (r.error || r.timedOut || r.status === 0 || r.status === null) continue;
    const text = stripAnsi(`${r.stdout || ''}\n${r.stderr || ''}`).trim();
    failures.push({ name: s.name, output: text.length > 2000 ? text.slice(0, 2000) + '\n… (truncated)' : text });
  }
  return failures;
}

module.exports = { runCheck, runOnEdit, trim, stripAnsi };
