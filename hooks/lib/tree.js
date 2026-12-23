'use strict';
// Ending a command together with everything it started.
// Run as a script (`node tree.js <ms> <command> [max bytes]`) it is a shell that does so after <ms>, when it exits
// TIMED_OUT, or once the command has printed more than <max bytes>.
// Windows needs that: spawnSync's own limits end only the shell, and once the shell is gone nothing can
// find what it had started. The tree has to be ended from its top while the top is still alive.

const fs = require('fs');
const { spawn, spawnSync } = require('child_process');

const TIMED_OUT = 124; // what timeout(1) exits with
const WINDOWS = process.platform === 'win32';

// pid: a live process on Windows; elsewhere the leader of its own process group (spawned with detached: true).
function killTree(pid) {
  if (WINDOWS) return void spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Group already gone.
  }
}

function signal(pid, name) {
  try {
    process.kill(pid, name);
  } catch {
    // Already gone.
  }
}

// [state, parent pid, ..., start time (the 20th)] of a process on Linux.
function procStat(pid) {
  const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  return s.slice(s.lastIndexOf(')') + 2).split(' '); // the name before it may hold spaces and brackets
}

function running(pid) {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if (e.code !== 'EPERM') return false;
  }
  if (process.platform !== 'linux') return true;
  try {
    return procStat(pid)[0] !== 'Z'; // dead, but not yet collected by its parent
  } catch (e) {
    return e.code !== 'ENOENT' && e.code !== 'ESRCH';
  }
}

// When a process started, as text that is the same every time it is asked. With the pid that names one process; a
// pid alone may by now belong to another program. '' when it is not running, null when that cannot be told.
function startedAt(pid) {
  if (!running(pid)) return '';
  // It may end while it is being asked: Windows soon gives a dead process's pid to another, often a short-lived one.
  return askStart(pid) || (running(pid) ? null : '');
}

function askStart(pid) {
  try {
    if (process.platform === 'linux') return procStat(pid)[19];
  } catch {
    return '';
  }
  const opts = { encoding: 'utf8', windowsHide: true, timeout: 5000, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } };
  const r = WINDOWS
    ? spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${Number(pid)}).StartTime.ToFileTimeUtc()`], opts)
    : spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], opts);
  return r.status === 0 ? r.stdout.trim() : '';
}

// The pids below `pid`, and those with `mark` (NAME=value) in their environment together with what is below them. The
// mark finds what was started in the background and outlived its parent, which no longer hangs from the tree.
// Not on Windows. On macOS the system's own programs hide their environment.
function family(pid, mark) {
  const all = [];
  if (process.platform === 'linux') {
    for (const name of fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
      try {
        const [state, ppid] = procStat(name);
        if (state === 'Z') continue;
        const p = { pid: Number(name), ppid: Number(ppid) };
        all.push(p);
        p.marked = fs.readFileSync(`/proc/${name}/environ`, 'utf8').split('\0').includes(mark);
      } catch {
        // Gone meanwhile, or another user's.
      }
    }
  } else {
    const env = { ...process.env };
    delete env[mark.split('=')[0]]; // so ps does not find itself
    const r = spawnSync('ps', ['-AEww', '-o', 'pid=,ppid=,stat=,command='], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
    for (const line of (r.stdout || '').split('\n')) {
      const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s(.*)$/);
      if (m && !m[3].startsWith('Z')) all.push({ pid: Number(m[1]), ppid: Number(m[2]), marked: m[4].split(' ').includes(mark) });
    }
  }
  const mine = new Set(all.filter((p) => p.marked).map((p) => p.pid));
  mine.delete(process.pid); // `potato loop stop` may itself be run from inside
  for (let size = -1; size !== mine.size; ) {
    size = mine.size;
    for (const p of all) if (p.pid !== process.pid && (p.ppid === pid || mine.has(p.ppid))) mine.add(p.pid);
  }
  return [...mine];
}

// killTree, plus what left the process group: Claude Code gives each shell command a group of its own.
// pid is null when the top is already gone and only marked processes can be left.
function killFamily(pid, mark) {
  if (WINDOWS) return pid ? killTree(pid) : undefined;
  if (pid) signal(pid, 'SIGSTOP'); // so it starts nothing more while the rest is being found
  for (let i = 0; i < 5; i++) {
    const found = family(pid, mark).filter((p) => p !== pid);
    if (!found.length) break;
    for (const p of found) signal(p, 'SIGKILL');
  }
  if (!pid) return;
  signal(pid, 'SIGKILL');
  killTree(pid);
}

function main(ms, command, maxBytes) {
  const child = spawn(command, { shell: true, detached: !WINDOWS, stdio: ['inherit', 'pipe', 'pipe'] });
  const timer = setTimeout(() => {
    process.exitCode = TIMED_OUT;
    killTree(child.pid);
  }, ms);
  let bytes = 0;
  for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    // The tree is ended before the byte that breaks the limit is passed on: that byte makes the caller's
    // spawnSync end this process, and then nothing is left to find the tree.
    from.on('data', (d) => {
      const before = bytes;
      bytes += d.length;
      if (before <= maxBytes && bytes > maxBytes) killTree(child.pid);
    });
    from.pipe(to);
  }
  child.on('error', (e) => {
    process.stderr.write(`${e.message}\n`);
    process.exit(127);
  });
  // Not process.exit(): output may still be on its way through.
  child.on('exit', (code) => {
    clearTimeout(timer);
    process.exitCode ??= code === null ? 1 : code;
  });
}

if (require.main === module) main(Number(process.argv[2]), process.argv[3], Number(process.argv[4]) || Infinity);

module.exports = { killTree, killFamily, family, running, startedAt, TIMED_OUT };
