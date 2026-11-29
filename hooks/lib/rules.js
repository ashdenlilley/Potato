#!/usr/bin/env node
'use strict';
// Deterministic pattern rules + suppression detection.
// Self-contained on purpose: `potato init` vendors this file to .potato/check.js
// so CI and humans run the same rules without the plugin installed.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const VERSION = 1;

const SUPPRESSIONS = [
  { id: 'eslint-disable', re: /eslint-disable/, what: 'ESLint suppression' },
  { id: 'ts-ignore', re: /@ts-(ignore|nocheck|expect-error)/, what: 'TypeScript suppression' },
  { id: 'biome-ignore', re: /biome-ignore/, what: 'Biome suppression' },
  { id: 'type-ignore', re: /#\s*type:\s*ignore/, what: 'Python type suppression' },
  { id: 'pyright-ignore', re: /#\s*pyright:\s*ignore/, what: 'Pyright suppression' },
  { id: 'noqa', re: /#\s*noqa\b/, what: 'Ruff/flake8 suppression' },
  { id: 'pylint-disable', re: /#\s*pylint:\s*disable/, what: 'Pylint suppression' },
  { id: 'nolint', re: /\/\/\s*nolint\b/, what: 'golangci-lint suppression' },
  { id: 'rust-allow', re: /#!?\[allow\(/, what: 'Rust lint suppression' },
  { id: 'rust-ignore', re: /#\[ignore\b/, what: 'ignored Rust test' },
  { id: 'js-skip', re: /\b(describe|it|test|context|suite)\.(skip|only)\s*\(/, what: 'skipped or focused test' },
  { id: 'js-xtest', re: /\b(xit|xdescribe|xtest|fit|fdescribe)\s*\(/, what: 'skipped or focused test' },
  { id: 'py-skip', re: /@(pytest\.mark\.skip|unittest\.skip)/, what: 'skipped test' },
];

// Suppression markers only mean something in source code. Docs, data and the ledger may quote them.
const CODE = /\.(js|jsx|ts|tsx|mjs|cjs|mts|cts|vue|svelte|astro|py|pyi|ipynb|go|rs)$/i;

function isCode(rel) {
  return CODE.test(rel) && !rel.startsWith('.potato/');
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function globToRegExp(glob) {
  let re = '';
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else {
          re += '.*';
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '{') {
      depth++;
      re += '(?:';
    } else if (c === '}' && depth > 0) {
      depth--;
      re += ')';
    } else if (c === ',' && depth > 0) {
      re += '|';
    } else {
      re += c.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
    }
  }
  return new RegExp('^' + re + '$');
}

const globCache = new Map();
function matchGlob(rel, glob) {
  let re = globCache.get(glob);
  if (!re) {
    re = globToRegExp(glob);
    globCache.set(glob, re);
  }
  if (re.test(rel)) return true;
  return !glob.includes('/') && re.test(rel.split('/').pop());
}

function matchAny(rel, globs) {
  return Array.isArray(globs) && globs.some((g) => matchGlob(rel, g));
}

function rulesPath(root) {
  return path.join(root, '.potato', 'rules.json');
}

function loadRules(root) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(rulesPath(root), 'utf8'));
  } catch (e) {
    return { rules: [], error: e.code === 'ENOENT' ? null : `.potato/rules.json: ${e.message}` };
  }
  const rules = [];
  const bad = [];
  for (const r of Array.isArray(raw.rules) ? raw.rules : []) {
    try {
      rules.push({ ...r, re: new RegExp(r.pattern, (r.flags || '').replace(/[gy]/g, '')) });
    } catch (e) {
      bad.push(`${r.id || '?'}: ${e.message}`);
    }
  }
  return { rules, error: bad.length ? `.potato/rules.json: ${bad.join('; ')}` : null };
}

function ruleApplies(rule, rel) {
  if (rule.paths && rule.paths.length && !matchAny(rel, rule.paths)) return false;
  return !matchAny(rel, rule.except);
}

// lines: [{ n, text }]
function scanRules(lines, rel, rules) {
  const hits = [];
  for (const rule of rules) {
    if (!ruleApplies(rule, rel)) continue;
    for (const l of lines) {
      if (rule.re.test(l.text)) {
        hits.push({ file: rel, line: l.n, id: rule.id, message: rule.message, text: l.text.trim().slice(0, 160) });
      }
    }
  }
  return hits;
}

function suppressionsIn(text, allow) {
  const found = [];
  for (const s of SUPPRESSIONS) {
    if (allow && allow.includes(s.id)) continue;
    const m = text.match(new RegExp(s.re.source, 'g'));
    if (m) found.push({ id: s.id, what: s.what, count: m.length });
  }
  return found;
}

function scanSuppressions(lines, rel, allow) {
  if (!isCode(rel)) return [];
  const hits = [];
  for (const l of lines) {
    for (const s of SUPPRESSIONS) {
      if (allow && allow.includes(s.id)) continue;
      if (s.re.test(l.text)) {
        hits.push({
          file: rel,
          line: l.n,
          id: 'no-new-suppression',
          message: `New ${s.what}. Fix the root cause instead of silencing the check.`,
          text: l.text.trim().slice(0, 160),
        });
      }
    }
  }
  return hits;
}

function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || '' };
}

function allLines(root, rel) {
  let text;
  try {
    const buf = fs.readFileSync(path.join(root, rel));
    if (buf.length > 2 * 1024 * 1024 || buf.subarray(0, 8000).includes(0)) return [];
    text = buf.toString('utf8');
  } catch {
    return [];
  }
  return text.split('\n').map((t, i) => ({ n: i + 1, text: t }));
}

// Lines added to `rel` relative to `base`. Untracked files and non-git trees count as fully added.
function addedLines(root, rel, base) {
  const tracked = git(root, ['ls-files', '--error-unmatch', '--', rel]);
  if (!tracked.ok) return allLines(root, rel);
  const d = git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', base || 'HEAD', '--', rel]);
  if (!d.ok) return allLines(root, rel);
  const lines = [];
  let n = 0;
  for (const row of d.out.split('\n')) {
    const h = row.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) {
      n = Number(h[1]);
    } else if (n && row.startsWith('+') && !row.startsWith('+++')) {
      lines.push({ n: n++, text: row.slice(1) });
    }
  }
  return lines;
}

function formatHits(hits, limit) {
  const max = limit || 30;
  const rows = hits.slice(0, max).map((h) => `${h.file}:${h.line}  [${h.id}] ${h.message}\n    ${h.text}`);
  if (hits.length > max) rows.push(`… and ${hits.length - max} more`);
  return rows.join('\n');
}

// Scan a set of files. mode 'added' = only lines added since base (the ratchet); 'all' = whole files.
function scanFiles(root, files, opts) {
  const o = opts || {};
  const { rules, error } = loadRules(root);
  const hits = [];
  for (const rel of files) {
    if (rel.startsWith('.potato/')) continue;
    const lines = o.mode === 'all' ? allLines(root, rel) : addedLines(root, rel, o.base);
    if (!lines.length) continue;
    hits.push(...scanRules(lines, rel, rules));
    if (o.suppressions && !matchAny(rel, o.exclude)) hits.push(...scanSuppressions(lines, rel, o.allow));
  }
  return { hits, error, ruleCount: rules.length };
}

function main(argv) {
  const root = process.cwd();
  const baseAt = argv.indexOf('--base');
  let base = baseAt >= 0 ? argv[baseAt + 1] : null;
  let files;
  let mode = 'all';
  if (base) {
    const mb = git(root, ['merge-base', base, 'HEAD']);
    if (mb.ok) base = mb.out.trim();
    files = git(root, ['diff', '--name-only', '--diff-filter=AMR', base]).out.split('\n').filter(Boolean);
    mode = 'added';
  } else {
    files = git(root, ['ls-files']).out.split('\n').filter(Boolean);
  }
  let guard;
  try {
    guard = JSON.parse(fs.readFileSync(path.join(root, '.potato', 'config.json'), 'utf8')).guard || {};
  } catch {
    guard = {};
  }
  const res = scanFiles(root, files, {
    mode,
    base,
    suppressions: mode === 'added',
    allow: guard.allow,
    exclude: guard.exclude,
  });
  if (res.error) console.error(res.error);
  if (res.hits.length) {
    console.error(formatHits(res.hits, 200));
    console.error(`\npotato: ${res.hits.length} violation(s) in ${mode === 'added' ? 'added lines' : 'tracked files'}.`);
    process.exit(1);
  }
  console.log(`potato: ${res.ruleCount} rule(s), ${files.length} file(s), clean.`);
}

module.exports = {
  VERSION,
  SUPPRESSIONS,
  isCode,
  toPosix,
  globToRegExp,
  matchGlob,
  matchAny,
  rulesPath,
  loadRules,
  ruleApplies,
  scanRules,
  suppressionsIn,
  scanSuppressions,
  addedLines,
  allLines,
  formatHits,
  scanFiles,
};

if (require.main === module) main(process.argv.slice(2));
