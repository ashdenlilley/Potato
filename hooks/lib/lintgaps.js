'use strict';
// Lint rules the project's own linter has but has not switched on, for mistakes agents are known to make:
// errors swallowed, debris left behind, types switched off. `potato doctor` lists them; nothing here
// enforces them. Once a rule is on, the linter's own parser does the job on every edit and at the gate.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ESLINT = [
  { rule: 'no-empty', why: 'an empty catch block hides the error' },
  { rule: 'no-debugger', why: 'a debugger statement gets left behind' },
  { rule: 'no-unused-vars', alt: '@typescript-eslint/no-unused-vars', why: 'dead code gets left behind' },
  { rule: '@typescript-eslint/no-explicit-any', ts: true, why: '`any` switches the type checker off' },
];

const RUFF = [
  { rule: 'E722', why: 'a bare `except:` hides the error' },
  { rule: 'BLE001', why: '`except Exception` with no re-raise hides the error' },
  { rule: 'S110', why: '`except: pass` swallows the error' },
  { rule: 'F841', why: 'an unused variable gets left behind' },
  { rule: 'T100', why: 'a debugger call gets left behind' },
];

const RUFF_DEFAULT = ['E4', 'E7', 'E9', 'F'];

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// resolved: the `rules` object of `eslint --print-config`. A rule is on unless its severity is 0 or "off".
function eslintGaps(resolved) {
  const on = (name) => {
    const v = resolved[name];
    const sev = Array.isArray(v) ? v[0] : v;
    return sev !== undefined && sev !== 0 && sev !== 'off';
  };
  const ts = Object.keys(resolved).some((k) => k.startsWith('@typescript-eslint/'));
  return ESLINT.filter((w) => (!w.ts || ts) && !on(w.rule) && !(w.alt && on(w.alt))).map((w) => ({ tool: 'eslint', rule: w.rule, why: w.why }));
}

// toml: ruff.toml, or pyproject.toml (only its [tool.ruff...] tables are read).
function ruffGaps(toml, pyproject) {
  const text = pyproject
    ? String(toml).split(/^(?=\[)/m).filter((t) => /^\[tool\.ruff[.\]]/.test(t)).join('\n')
    : String(toml);
  const lists = { select: null, 'extend-select': [], ignore: [], 'extend-ignore': [] };
  for (const m of text.matchAll(/^\s*(extend-select|select|extend-ignore|ignore)\s*=\s*\[([^\]]*)\]/gm))
    lists[m[1]] = (lists[m[1]] || []).concat([...m[2].matchAll(/["']([A-Za-z0-9]+)["']/g)].map((x) => x[1]));
  const selected = (lists.select || RUFF_DEFAULT).concat(lists['extend-select']);
  const ignored = lists.ignore.concat(lists['extend-ignore']);
  const covers = (list, code) => list.some((p) => p === 'ALL' || code.startsWith(p));
  return RUFF.filter((w) => !covers(selected, w.rule) || covers(ignored, w.rule)).map((w) => ({ tool: 'ruff', rule: w.rule, why: w.why }));
}

// errcheck is on by default in golangci-lint; it is a gap only when the config turns it off.
function golangciGaps(yaml) {
  // Read line by line: which list each `- errcheck` item sits under.
  let list = '';
  let listed = false;
  let disabled = false;
  let none = false;
  for (const line of String(yaml).split('\n')) {
    const key = line.match(/^\s*([\w-]+):\s*(.*)$/);
    const item = line.match(/^\s*-\s*([\w-]+)/);
    if (key) {
      list = key[1];
      if ((key[1] === 'disable-all' && /^true\b/.test(key[2])) || (key[1] === 'default' && /^none\b/.test(key[2]))) none = true;
    } else if (item && item[1] === 'errcheck') {
      listed = true;
      if (list === 'disable') disabled = true;
    }
  }
  return disabled || (none && !listed) ? [{ tool: 'golangci-lint', rule: 'errcheck', why: 'an unchecked error is an ignored failure' }] : [];
}

// One JS or TS file for ESLint to resolve its config against.
function sample(dir) {
  const r = spawnSync('git', ['ls-files', '--', '*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs'], { cwd: dir, encoding: 'utf8' });
  return (r.stdout || '').split('\n').find((f) => f && !/(^|\/)(node_modules|dist|build)\//.test(f) && !/\.config\./.test(f)) || null;
}

function eslintResolved(dir) {
  const bin = path.join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'eslint.cmd' : 'eslint');
  const file = fs.existsSync(bin) && sample(dir);
  if (!file) return null;
  const win = process.platform === 'win32';
  const r = spawnSync(win ? `"${bin}" --print-config "${file}"` : bin, win ? [] : ['--print-config', file], { cwd: dir, shell: win, encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
  try {
    return JSON.parse(r.stdout).rules || {};
  } catch {
    return null; // no config for that file, or an ESLint too old to print one: say nothing
  }
}

// dirs: project directories relative to root (the root and any package directory the gate runs in).
function find(root, dirs) {
  const gaps = [];
  for (const rel of [...new Set(dirs && dirs.length ? dirs : ['.'])]) {
    const dir = path.join(root, rel);
    const tag = rel === '.' ? '' : `${rel}: `;
    const add = (list) => gaps.push(...list.map((g) => ({ ...g, where: tag })));
    const resolved = eslintResolved(dir);
    if (resolved) add(eslintGaps(resolved));
    const ruffToml = read(path.join(dir, 'ruff.toml')) || read(path.join(dir, '.ruff.toml'));
    const pyproject = read(path.join(dir, 'pyproject.toml'));
    if (ruffToml) add(ruffGaps(ruffToml, false));
    else if (/^\[tool\.ruff[.\]]/m.test(pyproject)) add(ruffGaps(pyproject, true));
    const golangci = read(path.join(dir, '.golangci.yml')) || read(path.join(dir, '.golangci.yaml'));
    if (golangci) add(golangciGaps(golangci));
  }
  return gaps;
}

module.exports = { find, eslintGaps, ruffGaps, golangciGaps };
