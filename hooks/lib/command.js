'use strict';
// How potato's CLI is run. Nothing puts it on PATH, so every message that names a command names it by path.
// The path is worked out from this file each time it is said: an update moves the plugin, and two versions
// can be live at once, so a path kept anywhere else could run the wrong one.

const path = require('path');

const CLI = path.join(__dirname, '..', '..', 'cli', 'potato.js');

// One spelling that Bash and PowerShell read the same way: forward slashes, and single quotes only when the
// path holds something double quotes would expand.
function quote(file, platform = process.platform) {
  const p = platform === 'win32' ? file.replace(/\\/g, '/') : file;
  return /[$`"\\]/.test(p) ? `'${p.replace(/'/g, `'\\''`)}'` : `"${p}"`;
}

const potato = (args) => `node ${quote(CLI)} ${args}`;

module.exports = { CLI, potato, quote };
