'use strict';
// A map, not a manual: where code lives, so the agent extends what exists instead of adding beside it.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SKIP = new Set(['node_modules', '.git', 'vendor', 'target', 'dist', 'build', 'out', '.venv', 'venv', '__pycache__', '.next', 'coverage']);

function tracked(root) {
  const r = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.split('\n').filter(Boolean);
  const files = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (files.length > 5000 || SKIP.has(e.name) || e.name.startsWith('.')) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < 6) walk(rel, depth + 1);
      } else files.push(rel);
    }
  };
  walk('', 0);
  return files;
}

function build(root, opts) {
  const o = { maxLines: 24, depth: 2, ...(opts || {}) };
  const files = tracked(root).filter((f) => !f.split('/').some((p) => SKIP.has(p)));
  if (!files.length) return '';
  const dirs = new Map();
  for (const f of files) {
    const parts = f.split('/');
    const key = parts.length === 1 ? '.' : parts.slice(0, Math.min(o.depth, parts.length - 1)).join('/');
    const d = dirs.get(key) || { n: 0, exts: new Map() };
    d.n++;
    const ext = path.extname(f).toLowerCase() || '(none)';
    d.exts.set(ext, (d.exts.get(ext) || 0) + 1);
    dirs.set(key, d);
  }
  const rows = [...dirs]
    .filter(([k]) => k !== '.' && !k.startsWith('.'))
    .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
    .slice(0, o.maxLines)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, d]) => {
      const top = [...d.exts].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([e, n]) => `${e} ${n}`).join(', ');
      return `${k}/  ${d.n} (${top})`;
    });
  if (!rows.length) return '';
  const more = dirs.size - 1 - rows.length;
  return `Map (${files.length} files; extend what is here before adding beside it):\n${rows.join('\n')}${more > 0 ? `\n… ${more} more directories` : ''}`;
}

module.exports = { build };
