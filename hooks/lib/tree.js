'use strict';
// Ending a command together with everything it started.
// Run as a script (`node tree.js <ms> <command>`) it is a shell that does so after <ms> and exits TIMED_OUT.
// Windows needs that: spawnSync's own timeout ends only the shell, and once the shell is gone nothing can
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

function main(ms, command) {
  const child = spawn(command, { shell: true, detached: !WINDOWS, stdio: 'inherit' });
  setTimeout(() => {
    killTree(child.pid);
    process.exit(TIMED_OUT);
  }, ms);
  child.on('error', (e) => {
    process.stderr.write(`${e.message}\n`);
    process.exit(127);
  });
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
}

if (require.main === module) main(Number(process.argv[2]), process.argv[3]);

module.exports = { killTree, TIMED_OUT };
