'use strict';
// Shared plumbing for every hook and the CLI: stdin, project root, state, modes, output.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const MODES = ['off', 'advise', 'gate', 'strict'];

const DEFAULTS = {
  mode: 'gate',
  checks: null, // null = auto-detect. Otherwise [{ name, kind, run, cwd, timeout }]
  extraChecks: [],
  onEdit: null, // null = auto-detect. Otherwise [{ name, glob, run }] with {file} placeholder
  // preexisting: 'fix' blocks on any red check; 'report' blocks only on failures this session caused.
  // skipNonCode: a docs-only change since the last green gate does not re-run the checks.
  // scope: 'changed' runs every check in full until the suite has been green once in the session, then each
  // check's scoped form where it has one; 'full' always runs the whole command.
  gate: { maxAttempts: 5, outputChars: 3000, checkTimeout: 300, preexisting: 'fix', skipNonCode: true, nonCode: [], scope: 'changed' },
  // promote: 'now' has the agent turn a correction into a check in the same session; 'later' logs it to .potato/backlog/.
  ratchet: { promote: 'now' },
  guard: { allow: [], exclude: [], protected: [], tests: [], dependencies: 'ask' },
  prose: { files: ['CLAUDE.md', 'AGENTS.md', '.claude/CLAUDE.md'], budget: 200 },
  review: { suggestAtLines: 400 },
  report: { required: true },
  shrink: { enabled: true, maxChars: 8000 },
  map: { enabled: true, maxLines: 24 },
};

const PROTECTED = [
  '.eslintrc*',
  'eslint.config.*',
  'biome.json',
  'biome.jsonc',
  'tsconfig*.json',
  'jsconfig.json',
  'ruff.toml',
  '.ruff.toml',
  'mypy.ini',
  '.mypy.ini',
  'pyrightconfig.json',
  '.flake8',
  'pytest.ini',
  'tox.ini',
  '.golangci.yml',
  '.golangci.yaml',
  'clippy.toml',
  '.clippy.toml',
  'jest.config.*',
  'vitest.config.*',
  'playwright.config.*',
  '.pre-commit-config.yaml',
  'lefthook.yml',
  'lefthook.yaml',
  '.husky/**',
  '.github/workflows/**',
  '.gitlab-ci.yml',
  '.circleci/**',
  '.potato/config.json',
  '.potato/rules.json',
  '.potato/check.js',
];

// Files whose change cannot break a lint, type or test run.
const NON_CODE = ['**/*.md', '**/*.mdx', '**/*.txt', '**/*.rst', '**/*.adoc', '.potato/ledger/**', '.potato/debt/**', '.potato/backlog/**', '.potato/rules.json'];

const TESTS = [
  '**/*.test.*',
  '**/*.spec.*',
  '**/*_test.go',
  '**/test_*.py',
  '**/*_test.py',
  '**/__tests__/**',
  'tests/**',
  'test/**',
  '**/tests/**',
  'e2e/**',
];

function readStdin(ms) {
  return new Promise((resolve) => {
    let data = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      // Stop holding the event loop open if the harness never closes stdin.
      process.stdin.pause();
      if (typeof process.stdin.unref === 'function') process.stdin.unref();
      try {
        resolve(data.trim() ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    };
    const timer = setTimeout(finish, ms || 1000);
    if (timer.unref) timer.unref();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      data += c;
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

function findRoot(start) {
  const first = path.resolve(process.env.CLAUDE_PROJECT_DIR || start || process.cwd());
  let dir = first;
  for (;;) {
    if (fs.existsSync(path.join(dir, '.potato')) || fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return first;
    dir = up;
  }
}

function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

function stateDir(root) {
  if (process.env.POTATO_STATE_DIR) return process.env.POTATO_STATE_DIR;
  const base = configDir();
  const key = crypto.createHash('sha1').update(root).digest('hex').slice(0, 16);
  return path.join(base, 'potato', 'projects', key);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function loadConfig(root) {
  const file = path.join(root, '.potato', 'config.json');
  let user = {};
  let error = null;
  if (fs.existsSync(file)) {
    try {
      user = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      error = `.potato/config.json is not valid JSON (${e.message}); using defaults.`;
    }
  }
  const cfg = { ...DEFAULTS, ...user };
  for (const k of ['gate', 'ratchet', 'guard', 'prose', 'review', 'report', 'shrink', 'map']) cfg[k] = { ...DEFAULTS[k], ...(user[k] || {}) };
  cfg.guard.protected = PROTECTED.concat(cfg.guard.protected || []);
  cfg.guard.tests = TESTS.concat(cfg.guard.tests || []);
  cfg.gate.nonCode = NON_CODE.concat(cfg.gate.nonCode || []);
  cfg.error = error;
  return cfg;
}

function userOption(name) {
  const v = process.env[`CLAUDE_PLUGIN_OPTION_${name.toUpperCase()}`];
  return v === undefined ? '' : String(v).trim();
}

function defaultMode(cfg) {
  const m = process.env.POTATO_MODE || (cfg && cfg.mode) || 'gate';
  return MODES.includes(m) ? m : 'gate';
}

function safeId(id) {
  return String(id || 'none').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
}

function sessionFile(root, sid) {
  return path.join(stateDir(root), 'sessions', `${safeId(sid)}.json`);
}

function loadSession(root, sid) {
  return readJson(sessionFile(root, sid), null);
}

function saveSession(root, sid, state) {
  writeJson(sessionFile(root, sid), state);
}

function touchedFile(root, sid) {
  return path.join(stateDir(root), 'sessions', `${safeId(sid)}.touched`);
}

// Append-only so parallel PostToolUse hooks never clobber each other.
function recordTouched(root, sid, rel) {
  const file = touchedFile(root, sid);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, rel + '\n');
}

function readTouched(root, sid) {
  try {
    return [...new Set(fs.readFileSync(touchedFile(root, sid), 'utf8').split('\n').filter(Boolean))];
  } catch {
    return [];
  }
}

function logEvent(root, event) {
  try {
    const file = path.join(stateDir(root), 'events.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), ...event }) + '\n');
  } catch {
    // Telemetry is best effort; never fail a hook over it.
  }
}

function readEvents(root) {
  try {
    return fs
      .readFileSync(path.join(stateDir(root), 'events.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

function prune(dir, days) {
  const cutoff = Date.now() - days * 86400000;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    const f = path.join(dir, n);
    try {
      if (fs.statSync(f).mtimeMs < cutoff) fs.rmSync(f, { force: true });
    } catch {
      // Raced with another session; ignore.
    }
  }
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj));
}

function emitContext(event, text) {
  emit({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
}

function relTo(root, file) {
  const rel = path.relative(root, path.resolve(root, file));
  return rel.split(path.sep).join('/');
}

// A hook that crashes must never wedge the session, and must never fail silently either:
// the human is told that checks did not run.
function run(main) {
  main().catch((e) => {
    process.stderr.write(`potato hook error: ${e && e.stack ? e.stack : e}\n`);
    const name = require('path').basename(process.argv[1] || 'hook');
    try {
      process.stdout.write(JSON.stringify({ systemMessage: `potato: ${name} crashed (${String((e && e.message) || e).slice(0, 200)}). Its checks did not run this time.` }));
    } catch {
      // stdout already closed: stderr above is all we can do.
    }
    process.exitCode = 0;
  });
}

module.exports = {
  MODES,
  DEFAULTS,
  readStdin,
  findRoot,
  configDir,
  stateDir,
  readJson,
  writeJson,
  loadConfig,
  userOption,
  defaultMode,
  loadSession,
  saveSession,
  recordTouched,
  readTouched,
  logEvent,
  readEvents,
  prune,
  emit,
  emitContext,
  relTo,
  run,
};
