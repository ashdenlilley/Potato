'use strict';
// Ending a command together with everything it started.
// Run as a script (`node tree.js <ms> <command> [max bytes]`) it is a shell that does so after <ms>, when it exits
// TIMED_OUT, or once the command has printed more than <max bytes>.
// Windows needs that: spawnSync's own limits end only the shell, and once the shell is gone nothing can
// find what it had started. The tree has to be ended from its top while the top is still alive.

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

module.exports = { killTree, TIMED_OUT };
