'use strict';
// Run checks. Success is silent; failure output is trimmed for a context window and kept in full on disk.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { stateDir, privateDir, writePrivate } = require('./runtime');
const { matchGlob, parseJson } = require('./rules');
const { q, packageManager } = require('./detect');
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
  privateDir(dir);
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

// Packages package.json asks for when none are installed here or in a folder above, else [].
function uninstalled(dir) {
  let pkg;
  try {
    pkg = parseJson(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) || {};
  } catch {
    return [];
  }
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'node_modules'))) return [];
    if (d === path.dirname(d)) return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  }
}

// How shells, env, cmd.exe, npx and Python say that the command itself is missing.
const NOT_FOUND = [
  /(?:^|: )([^\s:]+): (?:command )?not found$/m,
  /command not found: (\S+)$/m,
  /^env: \W?([\w./-]+)\W?: No such file or directory$/m,
  /: ([^\s:]+): No such file or directory$/m,
];
const NO_TOOL = [/^'([^'\n]+)' is not recognized as an internal or external command/m, /missing packages and no YES option: \["(@?[^"@]+)/, /^.*python[\w.]*: No module named ([\w.]+)$/im];

// Why a check could not start and what to do about it, or '' when it ran and failed. Only the wording depends on
// this: the check still counts as not passed. So when the output names a real failure, that wins.
function cannotRun(cwd, check, status, text, sig) {
  if (!fs.existsSync(cwd)) return `the folder ${check.cwd} does not exist.`;
  const packages = uninstalled(cwd);
  const install = `this project's packages are not installed. Run \`${packageManager(cwd)} install\`.`;
  for (const m of text.matchAll(/Cannot find (?:module|package) '([^'\n]+)'/g)) {
    const id = m[1].replace(/\\+/g, '/').split('node_modules/').pop();
    if (packages.some((p) => id === p || id.startsWith(`${p}/`))) return install;
  }
  if (sig.some((s) => !s.startsWith('#'))) return '';
  const find = (list) => list.map((re) => (text.match(re) || [])[1]).find(Boolean);
  // A Python tool's launcher whose own package is gone; any other missing module is the code's failure.
  const python = (text.match(/^ModuleNotFoundError: No module named '(\w+)'/m) || [])[1];
  const own = python && new RegExp(`^\\S*\\b${python}(?:\\.exe)?(?:\\s|$)`).test(check.run.trim()) ? python : '';
  const gone = status === 127 || status === 9009; // how a shell exits when it finds no such command
  const missing = (gone && find(NOT_FOUND)) || find(NO_TOOL) || own;
  if (!missing && !gone) return '';
  if (packages.length) return install;
  if (!missing) return `a command it uses was not found (exit ${status}). Install it, or have the human correct the command.`;
  return /[\\/]/.test(missing) ? `${missing} was not found. Put it back, or have the human correct the command.` : `${missing} is not installed. Install ${missing}, or have the human correct the command.`;
}

function runCheck(root, check, opts) {
  const o = opts || {};
  const timeoutMs = Math.max(1000, Math.min((check.timeout || o.timeout || 300) * 1000, o.budgetMs || Infinity));
  const cwd = path.join(root, check.cwd || '.');
  const r = run(check.run, null, { cwd, timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  const { ms, timedOut } = r;
  const okExit = check.okExit || [0];
  const ok = !timedOut && !r.error && okExit.includes(r.status);
  const res = { name: check.name, kind: check.kind, run: check.run, ok, ms, timedOut, code: r.status };
  if (!ok) {
    let full = `${r.stdout || ''}\n${r.stderr || ''}`;
    if (timedOut) full += `\n[potato] timed out after ${Math.round(timeoutMs / 1000)}s`;
    else if (r.error) full += `\n[potato] could not run: ${r.error.message}`;
    res.log = logFile(root, check.name);
    writePrivate(res.log, full);
    res.sig = signature(full);
    res.output = trim(full, o.outputChars || 3000, res.log) || `(no output, exit ${r.status})`;
    res.cannot = timedOut ? '' : cannotRun(cwd, check, r.status, stripAnsi(full).replace(/\r/g, ''), res.sig);
    if (res.cannot) res.output = `Could not run: ${res.cannot}\n${res.output}`;
  }
  return res;
}

function ext(file) {
  return path.extname(file).toLowerCase();
}

// Fast per-file sensors for one edited file. rel is posix-relative to root. An entry with `cannot` is about a command
// that could not start: that says nothing about the edit.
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
    const cannot = cannotRun(at.cwd, { ...s, run: String(s.run || s.argv[0]) }, r.status, text.replace(/\r/g, ''), signature(text));
    failures.push({ name: s.name, cannot, output: text.length > 2000 ? text.slice(0, 2000) + '\n… (truncated)' : text });
  }
  return failures;
}

module.exports = { runCheck, runOnEdit, trim, stripAnsi };
