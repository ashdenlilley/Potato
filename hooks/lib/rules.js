#!/usr/bin/env node
'use strict';
// Deterministic pattern rules + suppression detection.
// Self-contained on purpose: `potato init` vendors this file to .potato/check.js
// so CI and humans run the same rules without the plugin installed.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const VERSION = 2;

const JS = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro'];
const PY = ['.py', '.pyi', '.ipynb'];

// Each marker only counts in the languages where it means something, so Python's model.fit(
// or a Rust iterator's it.skip( are never mistaken for a skipped test. `only` narrows a marker to
// test files, where a call such as parser.Skip(2) or result.skipTest() can mean nothing else.
const PY_TEST = /(^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.py$|(^|\/)tests?\//;
const SUPPRESSIONS = [
  { id: 'eslint-disable-file', exts: JS, re: /eslint-disable(?!-(?:next-)?line)/, what: 'file-wide ESLint suppression' },
  { id: 'eslint-disable', exts: JS, re: /eslint-disable-(?:next-)?line/, what: 'ESLint suppression' },
  { id: 'ts-nocheck', exts: JS, re: /@ts-nocheck/, what: 'file-wide TypeScript suppression' },
  { id: 'ts-ignore', exts: JS, re: /@ts-(?:ignore|expect-error)/, what: 'TypeScript suppression' },
  { id: 'biome-ignore', exts: JS, re: /biome-ignore/, what: 'Biome suppression' },
  { id: 'js-skip', exts: JS, re: /(?<![.\w$])(?:describe|it|test|context|suite)\.(?:skip|only)\s*\(/, what: 'skipped or focused test' },
  { id: 'js-xtest', exts: JS, re: /(?<![.\w$])(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(/, what: 'skipped or focused test' },
  { id: 'type-ignore', exts: PY, re: /#\s*type:\s*ignore/, what: 'Python type suppression' },
  { id: 'pyright-ignore', exts: PY, re: /#\s*pyright:\s*ignore/, what: 'Pyright suppression' },
  { id: 'noqa', exts: PY, re: /#\s*noqa\b/, what: 'Ruff/flake8 suppression' },
  { id: 'pylint-disable', exts: PY, re: /#\s*pylint:\s*disable/, what: 'Pylint suppression' },
  { id: 'py-skip', exts: PY, re: /@(?:pytest\.mark\.(?:skip|xfail)|unittest\.(?:skip|expectedFailure))/, what: 'skipped test' },
  { id: 'py-skip-call', exts: PY, only: PY_TEST, re: /\bpytest\.(?:skip|xfail)\(|\.skipTest\(|\braise\s+(?:unittest\.)?SkipTest\b/, what: 'skipped test' },
  { id: 'nolint', exts: ['.go'], re: /\/\/\s*nolint\b/, what: 'golangci-lint suppression' },
  { id: 'go-skip', exts: ['.go'], only: /_test\.go$/, re: /\.Skip(?:f|Now)?\(/, what: 'skipped Go test' },
  { id: 'rust-allow', exts: ['.rs'], re: /#!?\[allow\(/, what: 'Rust lint suppression' },
  { id: 'rust-ignore', exts: ['.rs'], re: /#\[ignore\b/, what: 'ignored Rust test' },
];

const CODE = new Set(SUPPRESSIONS.flatMap((s) => s.exts));

// Suppression markers only mean something in source code. Docs, data and the ledger may quote them.
function isCode(rel) {
  return CODE.has(path.extname(rel).toLowerCase()) && !rel.startsWith('.potato/');
}

function markersFor(rel, allow) {
  const ext = path.extname(rel).toLowerCase();
  return SUPPRESSIONS.filter((s) => s.exts.includes(ext) && (!s.only || s.only.test(rel)) && !(allow && allow.includes(s.id)));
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
  return new RegExp('^' + re + ')'.repeat(depth) + '$');
}

const NEVER = /$^/;
const globCache = new Map();
function matchGlob(rel, glob) {
  let re = globCache.get(glob);
  if (!re) {
    try {
      re = globToRegExp(String(glob));
    } catch {
      re = NEVER; // A malformed glob matches nothing; it must never take a hook down.
    }
    globCache.set(glob, re);
  }
  if (re.test(rel)) return true;
  return !String(glob).includes('/') && re.test(rel.split('/').pop());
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

// [{ id, what, count }] for the markers present in `text`, as they apply to file `rel`.
function suppressionsIn(text, rel, allow) {
  const found = [];
  for (const s of markersFor(rel, allow)) {
    const m = text.match(new RegExp(s.re.source, 'g'));
    if (m) found.push({ id: s.id, what: s.what, count: m.length });
  }
  return found;
}

function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || '' };
}

function readText(root, rel) {
  try {
    const buf = fs.readFileSync(path.join(root, rel));
    if (buf.length > 2 * 1024 * 1024 || buf.subarray(0, 8000).includes(0)) return '';
    return buf.toString('utf8');
  } catch {
    return '';
  }
}

function allLines(root, rel) {
  const text = readText(root, rel);
  return text ? text.split('\n').map((t, i) => ({ n: i + 1, text: t })) : [];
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
    if (h) n = Number(h[1]);
    else if (n && row.startsWith('+')) lines.push({ n: n++, text: row.slice(1) }); // n is 0 until the first hunk, so the +++ header never lands here
  }
  return lines;
}

// Suppressions this change introduces: a net increase per marker against the base version of the file.
// Counting, not line-matching, so editing or moving a line that already carried a marker is not "new".
function newSuppressions(root, rel, opts) {
  const o = opts || {};
  if (!isCode(rel)) return [];
  const after = readText(root, rel);
  if (!after) return [];
  const baseRef = o.base || 'HEAD';
  const shown = git(root, ['show', `${baseRef}:${o.from || rel}`]);
  const before = shown.ok ? shown.out : '';
  const had = new Map(suppressionsIn(before, rel, o.allow).map((s) => [s.id, s.count]));
  const hits = [];
  let added = null;
  for (const s of suppressionsIn(after, rel, o.allow)) {
    const extra = s.count - (had.get(s.id) || 0);
    if (extra <= 0) continue;
    if (!added) added = shown.ok ? addedLines(root, rel, baseRef) : allLines(root, rel);
    const marker = SUPPRESSIONS.find((m) => m.id === s.id);
    const where = added.filter((l) => marker.re.test(l.text)).slice(-extra);
    for (const l of where.length ? where : [{ n: 1, text: `(${extra} more than before)` }])
      hits.push({ file: rel, line: l.n, id: 'no-new-suppression', message: `New ${s.what}. Fix the root cause instead of silencing the check.`, text: l.text.trim().slice(0, 160) });
  }
  return hits;
}

function formatHits(hits, limit) {
  const max = limit || 30;
  const rows = hits.slice(0, max).map((h) => `${h.file}:${h.line}  [${h.id}] ${h.message}\n    ${h.text}`);
  if (hits.length > max) rows.push(`… and ${hits.length - max} more`);
  return rows.join('\n');
}

// Scan a set of files. mode 'added' = only what changed since base (the ratchet); 'all' = whole files.
// opts.renames maps a new path to the path it had at base. opts.notes is a second set of rules
// ({ id, re, paths, message }) whose matches come back as `noted`: things to mention, never failures.
function scanFiles(root, files, opts) {
  const o = opts || {};
  const { rules, error } = loadRules(root);
  const hits = [];
  const noted = [];
  for (const rel of files) {
    if (rel.startsWith('.potato/')) continue;
    const lines = o.mode === 'all' ? allLines(root, rel) : addedLines(root, rel, o.base);
    if (lines.length) hits.push(...scanRules(lines, rel, rules));
    if (lines.length && o.notes) noted.push(...scanRules(lines, rel, o.notes));
    if (o.suppressions && !matchAny(rel, o.exclude))
      hits.push(...newSuppressions(root, rel, { base: o.base, allow: o.allow, from: o.renames && o.renames[rel] }));
  }
  return { hits, noted, error, ruleCount: rules.length };
}

function listTracked(root) {
  const r = git(root, ['ls-files', '-z']);
  return r.ok ? r.out.split('\0').filter(Boolean) : null;
}

function main(argv) {
  const root = process.cwd();
  const baseAt = argv.indexOf('--base');
  let base = baseAt >= 0 ? argv[baseAt + 1] : null;
  let files;
  let mode = 'all';
  if (base) {
    const mb = git(root, ['merge-base', base, 'HEAD']);
    if (!mb.ok) {
      console.error(`potato: cannot find a merge base with "${base}". Fetch full history (fetch-depth: 0) so the change can be compared.`);
      process.exit(2);
    }
    base = mb.out.trim();
    const d = git(root, ['diff', '--name-only', '-z', '--no-renames', '--diff-filter=AM', base]);
    if (!d.ok) {
      console.error(`potato: git diff against ${base} failed.`);
      process.exit(2);
    }
    files = d.out.split('\0').filter(Boolean);
    mode = 'added';
  } else {
    files = listTracked(root);
    if (!files) {
      console.error('potato: not a git repository.');
      process.exit(2);
    }
  }
  let guard;
  try {
    guard = JSON.parse(fs.readFileSync(path.join(root, '.potato', 'config.json'), 'utf8')).guard || {};
  } catch {
    guard = {};
  }
  const res = scanFiles(root, files, { mode, base, suppressions: mode === 'added', allow: guard.allow, exclude: guard.exclude });
  if (res.error) console.error(res.error);
  if (res.hits.length) {
    console.error(formatHits(res.hits, 200));
    console.error(`\npotato: ${res.hits.length} violation(s) in ${mode === 'added' ? 'this change' : 'tracked files'}.`);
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
  newSuppressions,
  addedLines,
  allLines,
  readText,
  listTracked,
  formatHits,
  scanFiles,
};

if (require.main === module) main(process.argv.slice(2));
