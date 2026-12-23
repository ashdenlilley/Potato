#!/usr/bin/env node
'use strict';
// Deterministic pattern rules + suppression detection.
// Self-contained on purpose: `potato init` vendors this file to .potato/check.js
// so CI and humans run the same rules without the plugin installed.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const VERSION = 2;
// The potato release this runner's code last changed in; tests/release.test.js makes every change bump it. A vendored copy keeps it,
// so an older .potato/check.js can be told from a newer one whatever else (formatting, line endings) differs.
const RUNNER = '0.8.0';

// [major, minor, patch] of the RUNNER a runner's text carries, or null for a copy from before it was marked.
function runnerVersion(text) {
  const m = /\bRUNNER\s*=\s*['"](\d+)\.(\d+)\.(\d+)['"]/.exec(String(text));
  return m ? m.slice(1).map(Number) : null;
}

// Negative when a is older than b. An unmarked copy is older than any marked one.
function compareRunners(a, b) {
  if (!a || !b) return (a ? 1 : 0) - (b ? 1 : 0);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// { have, want } when root's .potato/check.js is an older runner than this one (have is null for an unmarked
// copy); null when it is this one, a newer one, or not there at all. Only ever older: telling a teammate on an
// older plugin to refresh a newer copy would downgrade CI.
function staleRunner(root) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, '.potato', 'check.js'), 'utf8');
  } catch {
    return null;
  }
  const have = runnerVersion(text);
  if (compareRunners(have, RUNNER.split('.').map(Number)) >= 0) return null;
  const from = have ? `potato ${have.join('.')}` : 'a potato from before 0.6.13';
  return {
    have: have && have.join('.'),
    want: RUNNER,
    message: `.potato/check.js is the rule runner from ${from}; this plugin's is ${RUNNER}, so CI checks rules differently from the hooks. For the human: run \`potato init\` and commit .potato/check.js to bring CI up to date.`,
  };
}

const JS = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro'];
const PY = ['.py', '.pyi', '.ipynb'];

// Each marker only counts in the languages where it means something, so Python's model.fit(
// or a Rust iterator's it.skip( are never mistaken for a skipped test. `only` narrows a marker to
// test files, where a call such as parser.Skip(2) or result.skipTest() can mean nothing else.
const PY_TEST = /(^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.py$|(^|\/)tests?\//;
const JS_TEST = /(^|[/._-])(?:test|spec|cy)s?\.[^/]+$|[a-z0-9](?:Test|Spec)s?\.[^/]+$|(^|\/)(?:__tests__|tests?|specs?|e2e|cypress)\//;
const SUPPRESSIONS = [
  { id: 'eslint-disable-file', exts: JS, re: /eslint-disable(?!-(?:next-)?line)/, what: 'file-wide ESLint suppression' },
  { id: 'eslint-disable', exts: JS, re: /eslint-disable-(?:next-)?line/, what: 'ESLint suppression' },
  { id: 'ts-nocheck', exts: JS, re: /@ts-nocheck/, what: 'file-wide TypeScript suppression' },
  { id: 'ts-ignore', exts: JS, re: /@ts-(?:ignore|expect-error)/, what: 'TypeScript suppression' },
  { id: 'biome-ignore', exts: JS, re: /biome-ignore/, what: 'Biome suppression' },
  { id: 'js-skip', exts: JS, re: /(?<![.\w$])(?:describe|it|test|context|suite)\.(?:skip|only)\s*\(/, what: 'skipped or focused test' },
  { id: 'js-xtest', exts: JS, only: JS_TEST, re: /(?<![.\w$])(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(/, what: 'skipped or focused test' },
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

// The compiled regex of one rule, or { problem } saying why it cannot be used.
function compileRule(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return { problem: 'not an object' };
  if (typeof r.pattern !== 'string') return { problem: 'no "pattern" string' };
  for (const k of ['paths', 'except'])
    if (r[k] !== undefined && !(Array.isArray(r[k]) && r[k].every((g) => typeof g === 'string'))) return { problem: `"${k}" is not a list of globs` };
  let re;
  try {
    re = new RegExp(r.pattern, (typeof r.flags === 'string' ? r.flags : '').replace(/[gy]/g, ''));
  } catch (e) {
    return { problem: e.message };
  }
  if (re.test('')) return { problem: 'the pattern matches the empty string, so it would flag lines with nothing wrong on them' };
  return { re };
}

// The one way to read JSON that a person or an editor wrote (package.json, potato's own config and rules):
// a byte-order mark from a Windows editor is not part of the JSON, and npm reads such a file without complaint.
const BOM = String.fromCharCode(0xfeff);
function parseJson(text) {
  const s = String(text);
  return JSON.parse(s.startsWith(BOM) ? s.slice(1) : s);
}
const parseRules = parseJson;

// { rules, error }. Never throws. A missing file is no rules and no error; anything else that keeps a rule from
// running is an error, and every rule that can run still does. Callers answering to a human must surface `error`:
// a rule that silently does not run is a check that silently passes.
function loadRules(root) {
  let raw;
  try {
    raw = parseRules(fs.readFileSync(rulesPath(root), 'utf8'));
  } catch (e) {
    return { rules: [], error: e.code === 'ENOENT' ? null : `.potato/rules.json: ${e.message}` };
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rules)) return { rules: [], error: '.potato/rules.json: must be an object with a "rules" array' };
  const rules = [];
  const bad = [];
  raw.rules.forEach((r, i) => {
    const c = compileRule(r);
    if (c.re) rules.push({ ...r, re: c.re });
    else bad.push(`${r && typeof r.id === 'string' ? r.id : `rule ${i + 1}`}: ${c.problem}`);
  });
  return { rules, error: bad.length ? `.potato/rules.json: ${bad.join('; ')}` : null };
}

function ruleApplies(rule, rel) {
  if (rule.paths && rule.paths.length && !matchAny(rel, rule.paths)) return false;
  return !matchAny(rel, rule.except);
}

// How long one rule may run over a change (or over one file, when whole files are scanned). An honest rule takes
// milliseconds; a pattern such as (a+)+$ can take years on one unlucky line.
const SLOW_MS = 2000;

// Runs fn, and is false if it was stopped after SLOW_MS. Nothing in JavaScript can interrupt a regular expression
// that is running except vm's timeout. A worker or child process could be killed instead, but costs tens of
// milliseconds on every scan; this costs a tenth of one.
let sandbox;
function inTime(fn) {
  sandbox = sandbox || vm.createContext({});
  sandbox.fn = fn;
  try {
    vm.runInContext('fn()', sandbox, { timeout: SLOW_MS });
    return true;
  } catch (e) {
    if (e && e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return false;
    throw e;
  }
}

// lines: [{ n, text }]. clock, kept over the files of one scan: spent is each rule's time so far; slow is the
// rules that ran out of it and where. Those are skipped from then on; what they had already found still counts.
function scanRules(lines, rel, rules, clock) {
  const todo = rules.filter((r) => !clock.slow.has(r));
  const found = new Map();
  let i = 0;
  let line;
  const run = () => {
    for (; i < todo.length; i++) {
      const rule = todo[i];
      const began = performance.now();
      const hits = [];
      found.set(rule, hits);
      line = 1;
      if (ruleApplies(rule, rel))
        for (const l of lines) {
          line = l.n;
          if (rule.re.test(l.text)) hits.push({ file: rel, line, id: rule.id, message: rule.message, text: l.text.trim().slice(0, 160) });
        }
      const spent = (clock.spent.get(rule) || 0) + performance.now() - began;
      clock.spent.set(rule, spent);
      if (spent > SLOW_MS) clock.slow.set(rule, { file: rel, line });
    }
  };
  while (i < todo.length) {
    const first = i;
    // Only the first rule of a run had all the time to itself. One stopped later gets a run of its own.
    if (!inTime(run) && i === first) clock.slow.set(todo[i++], { file: rel, line });
  }
  return [...found.values()].flat();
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

// env: the caller's temporary index (git.withMoveIndex), passed to the calls that read the moved file.
function git(root, args, env) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...(env ? { env } : {}) });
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

const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };

// A path as git prints it in a diff header: as is, or in C-style quotes with octal bytes for anything unusual.
function unquote(header) {
  const name = header.replace(/\t$/, ''); // git ends a name that has a space with a tab, quoted or not
  if (!name.startsWith('"')) return name;
  const bytes = [];
  for (let i = 1; i < name.length - 1; i++) {
    if (name[i] !== '\\') bytes.push(...Buffer.from(name[i]));
    else if (/[0-7]/.test(name[++i])) bytes.push(parseInt(name.slice(i, (i += 2) + 1), 8));
    else bytes.push(ESCAPES[name[i]] || name.charCodeAt(i));
  }
  return Buffer.from(bytes).toString('utf8');
}

// Lines added to `rel` relative to `base`. Untracked files and non-git trees count as fully added.
// `from` is the path `rel` had at base: diffing the pair lets git see the move, so a moved line is not new.
// Paths are literal (a name such as pages/[id].js is not a pattern), and only the diff whose new side is
// `rel` counts: when git does not pair the two (a rewrite), the output also holds the deletion of `from`.
// env: a temporary index in which an untracked `rel` is intent-to-add, so a plain mv is diffed as a move.
function addedLines(root, rel, base, from, env) {
  const tracked = git(root, ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', rel], env);
  if (!tracked.ok) return allLines(root, rel);
  const moved = from && from !== rel;
  const d = git(root, [
    '--literal-pathspecs',
    'diff',
    '-U0',
    '--no-color',
    '--no-ext-diff',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    '--relative', // the b/ header is then relative to root, as `rel` is
    ...(moved ? ['-M'] : []),
    base || 'HEAD',
    '--',
    ...(moved ? [from] : []),
    rel,
  ], env);
  if (!d.ok) return allLines(root, rel);
  const lines = [];
  let n = 0;
  let mine = false;
  for (const row of d.out.split('\n')) {
    if (row.startsWith('diff --git ')) {
      n = 0;
      mine = false;
      continue;
    }
    const h = row.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) n = mine ? Number(h[1]) : 0;
    // One literal file path gives one diff. With two, the name decides; a rename's paths come from git, so they
    // are spelled as git spells them (an edited file's path may differ in case on Windows, so it is not compared).
    else if (!n && row.startsWith('+++ ')) mine = moved ? unquote(row.slice(4)) === `b/${rel}` : row !== '+++ /dev/null';
    else if (n && row.startsWith('+')) lines.push({ n: n++, text: row.slice(1) }); // n is 0 outside a hunk, so a +++ header never lands here
  }
  return lines;
}

// A line as it is compared with an approved one: a formatter may re-indent it or change its quotes.
const plainLine = (text) => String(text).replace(/[\s'"`;,]+/g, '');

// Markers `after` has more of than `before`: [{ file, id, what, lines, n }], n of which are new. When a line that had
// one is reworded in the same edit, it cannot be told from the new one, so `lines` holds both.
function addedMarks(before, after, rel, allow) {
  const had = new Map(suppressionsIn(before, rel, allow).map((s) => [s.id, s.count]));
  const old = before.split('\n').map(plainLine);
  const fresh = after.split('\n').filter((l) => {
    const at = old.indexOf(plainLine(l));
    if (at >= 0) old.splice(at, 1);
    return at < 0;
  });
  return suppressionsIn(after, rel, allow)
    .map((s) => ({
      file: rel,
      id: s.id,
      what: s.what,
      lines: fresh.filter((l) => suppressionsIn(l, rel, allow).some((m) => m.id === s.id)).map((l) => l.trim()),
      n: s.count - (had.get(s.id) || 0),
    }))
    .filter((m) => m.n > 0);
}

// Debt entries written since base that say a person approved a suppression: [{ path, marks }]. One already there at
// base was for a marker that is there too, and must not cover the same line added again.
function acceptedIn(root, base) {
  const dir = '.potato/debt/';
  let names;
  try {
    names = fs.readdirSync(path.join(root, dir)).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const was = names.length ? new Set(git(root, ['ls-tree', '--name-only', '-z', base || 'HEAD', '--', dir]).out.split('\0')) : null;
  return names
    .filter((n) => !was.has(dir + n))
    .map((n) => {
      let marks;
      try {
        marks = parseJson(fs.readFileSync(path.join(root, dir, n), 'utf8')).accepts;
      } catch {
        marks = null;
      }
      return { path: dir + n, marks: Array.isArray(marks) ? marks.filter((m) => m && Array.isArray(m.lines) && m.n > 0) : [] };
    })
    .filter((e) => e.marks.length);
}

// Suppressions this change introduces: a net increase per marker against the base version of the file.
// Counting, not line-matching, so editing or moving a line that already carried a marker is not "new".
// o.accepted: marks a person approved (addedMarks). Each covers its own lines, n of them, while they are there; those
// come back in o.passed, if given, and not as hits.
function newSuppressions(root, rel, opts) {
  const o = opts || {};
  if (!isCode(rel)) return [];
  const after = readText(root, rel);
  if (!after) return [];
  const baseRef = o.base || 'HEAD';
  const shown = git(root, ['show', `${baseRef}:./${o.from || rel}`]);
  const before = shown.ok ? shown.out : '';
  const had = new Map(suppressionsIn(before, rel, o.allow).map((s) => [s.id, s.count]));
  const hits = [];
  let added = null;
  for (const s of suppressionsIn(after, rel, o.allow)) {
    let extra = s.count - (had.get(s.id) || 0);
    if (extra <= 0) continue;
    if (!added) added = shown.ok ? addedLines(root, rel, baseRef, o.from, o.env) : allLines(root, rel);
    const marker = SUPPRESSIONS.find((m) => m.id === s.id);
    let where = added.filter((l) => marker.re.test(l.text));
    for (const a of (o.accepted || []).filter((m) => m.file === rel && m.id === s.id)) {
      const lines = a.lines.map(plainLine);
      const used = where.filter((l) => lines.includes(plainLine(l.text))).slice(0, a.n);
      where = where.filter((l) => !used.includes(l));
      extra -= used.length;
      if (o.passed) o.passed.push(...used.map((l) => ({ file: rel, line: l.n, what: s.what, text: l.text.trim().slice(0, 160) })));
    }
    if (extra <= 0) continue;
    where = where.slice(-extra);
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

// Said wherever they pass, so that a reviewer sees what is switched off and on whose word.
function formatAccepted(list) {
  return `potato: accepted, because .potato/debt/ records a person's approval:\n${list.map((a) => `  ${a.file}:${a.line}  ${a.what}: ${a.text}`).join('\n')}`;
}

// Scan a set of files. mode 'added' = only what changed since base (the ratchet); 'all' = whole files.
// opts.renames maps a new path to the path it had at base; opts.env carries the temporary index under which
// a plainly moved (untracked) file was paired, for reading its lines. opts.notes is a second set of rules
// ({ id, re, paths, message }) whose matches come back as `noted`: things to mention, never failures.
// opts.accepted: suppressions a person approved; the ones found come back as `accepted`.
// slow: [{ id, file, message }] for each rule that was stopped. They are in `error` too, as rules that did not check everything.
function scanFiles(root, files, opts) {
  const o = opts || {};
  const { rules, error } = loadRules(root);
  const clock = { spent: new Map(), slow: new Map() };
  const hits = [];
  const noted = [];
  const accepted = [];
  for (const rel of files) {
    if (rel.startsWith('.potato/')) continue;
    const from = o.renames && o.renames[rel];
    const env = from ? o.env : undefined; // a new file that is not a move reads as all new, without a diff
    const lines = o.mode === 'all' ? allLines(root, rel) : addedLines(root, rel, o.base, from, env);
    if (o.mode === 'all') clock.spent.clear(); // a large repository is not a slow rule
    if (lines.length) hits.push(...scanRules(lines, rel, rules, clock));
    if (lines.length && o.notes) noted.push(...scanRules(lines, rel, o.notes, clock));
    if (o.suppressions && !matchAny(rel, o.exclude)) hits.push(...newSuppressions(root, rel, { base: o.base, allow: o.allow, accepted: o.accepted, passed: accepted, from, env }));
  }
  const slow = [...clock.slow].map(([{ id }, { file, line }]) => ({
    id,
    file,
    message: `rule "${id}" was stopped after ${SLOW_MS / 1000} s at ${file}:${line}, so it has not checked everything. For the human: rewrite its pattern in .potato/rules.json (the usual cause is a repeat inside a repeat: (a+)+ is a+), or list the file under the rule's "except"`,
  }));
  return { hits, noted, accepted, slow, error: [error, ...slow.map((s) => s.message)].filter(Boolean).join('\n') || null, ruleCount: rules.length };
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
  const renames = {};
  if (base) {
    const mb = git(root, ['merge-base', base, 'HEAD']);
    if (!mb.ok) {
      console.error(`potato: cannot find a merge base with "${base}". Fetch full history (fetch-depth: 0) so the change can be compared.`);
      process.exit(2);
    }
    base = mb.out.trim();
    // -M so a moved file is compared with where it came from, not scanned as all new.
    const d = git(root, ['diff', '--name-status', '-z', '-M', '--diff-filter=AMRC', '--relative', base]);
    if (!d.ok) {
      console.error(`potato: git diff against ${base} failed.`);
      process.exit(2);
    }
    files = [];
    // Entries are "A\0path\0" and "M\0path\0", or "R<score>\0old\0new\0" (and the same for C).
    const parts = d.out.split('\0');
    for (let i = 0; i + 1 < parts.length; ) {
      const status = parts[i++];
      if (!/^[RC]/.test(status)) {
        files.push(parts[i++]);
        continue;
      }
      const from = parts[i++];
      const to = parts[i++];
      files.push(to);
      if (status[0] === 'R') renames[to] = from; // a copy's lines are new where they now are
    }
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
    guard = parseJson(fs.readFileSync(path.join(root, '.potato', 'config.json'), 'utf8')).guard || {};
  } catch {
    guard = {};
  }
  const accepted = mode === 'added' ? acceptedIn(root, base).flatMap((e) => e.marks) : [];
  const res = scanFiles(root, files, { mode, base, suppressions: mode === 'added', allow: guard.allow, exclude: guard.exclude, accepted, renames });
  if (res.accepted.length) console.log(formatAccepted(res.accepted));
  if (res.hits.length) {
    console.error(formatHits(res.hits, 200));
    console.error(`\npotato: ${res.hits.length} violation(s) in ${mode === 'added' ? 'this change' : 'tracked files'}.`);
  }
  // Rules that cannot be read did not run, slow ones did not finish, and a check that did not run must not pass.
  if (res.error) {
    console.error(`${res.hits.length ? '\n' : ''}${res.error}\npotato: the rules above did not run, or did not finish. Fix .potato/rules.json.`);
    process.exit(2);
  }
  if (res.hits.length) process.exit(1);
  console.log(`potato: ${res.ruleCount} rule(s), ${files.length} file(s), clean.`);
}

module.exports = {
  VERSION,
  RUNNER,
  runnerVersion,
  compareRunners,
  staleRunner,
  SUPPRESSIONS,
  unquote,
  parseJson,
  isCode,
  toPosix,
  globToRegExp,
  matchGlob,
  matchAny,
  rulesPath,
  loadRules,
  parseRules,
  compileRule,
  inTime,
  suppressionsIn,
  addedMarks,
  acceptedIn,
  formatAccepted,
  newSuppressions,
  addedLines,
  allLines,
  readText,
  listTracked,
  formatHits,
  scanFiles,
};

if (require.main === module) main(process.argv.slice(2));
