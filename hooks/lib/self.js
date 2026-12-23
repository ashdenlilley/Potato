'use strict';
// The files that can switch potato off: its own state, which holds the mode and the approvals, and Claude Code's settings.

const fs = require('fs');
const path = require('path');
const rt = require('./runtime');
const { matchAny } = require('./rules');

// What potato keeps in a directory named by POTATO_STATE_DIR, which may hold other things too.
const KEPT = ['sessions', 'open', 'logs', 'worktrees', 'events.jsonl', 'doctor.json', 'notion.json', 'loop.json', 'loop.log', 'loop.stop', 'loop.session'];

// One spelling per file: links followed as far as the path exists, and no case where the system ignores it.
function same(file) {
  let there = path.resolve(file);
  const rest = [];
  while (!fs.existsSync(there) && path.dirname(there) !== there) {
    rest.unshift(path.basename(there));
    there = path.dirname(there);
  }
  try {
    there = fs.realpathSync.native(there);
  } catch {
    // Not ours to read: the path as it was given has to do.
  }
  const full = path.join(there, ...rest);
  return process.platform === 'linux' ? full : full.toLowerCase();
}

// Whether writing `abs` writes potato's state. A deletion or a move (`gone`) also takes what is below the path.
// `abs` may hold a shell's wildcards.
function isState(abs, gone) {
  const own = process.env.POTATO_STATE_DIR;
  const at = same(abs).split(path.sep);
  return [path.join(rt.configDir(), 'potato'), ...(own ? KEPT.map((n) => path.join(own, n)) : [])].some((dir) => {
    const to = same(dir).split(path.sep);
    return (gone || at.length >= to.length) && to.slice(0, at.length).every((name, i) => name === at[i] || matchAny(name, [at[i]]));
  });
}

const isSettings = (abs) => /[\\/]\.claude[\\/]settings(?:\.local)?\.json$/i.test(abs) || same(abs) === same(path.join(rt.configDir(), 'settings.json'));

module.exports = { isState, isSettings };
