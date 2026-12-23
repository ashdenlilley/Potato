'use strict';
// Shared plumbing for every hook and the CLI: stdin, project root, state, modes, output.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const rules = require('./rules');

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
  // reuse: a check that `potato doctor` ran green, on a tree unchanged since, is not run again.
  // fullEvery: after this many scoped green gates the next one runs every check in full (0 = never again).
  gate: { maxAttempts: 5, outputChars: 3000, checkTimeout: 300, preexisting: 'fix', skipNonCode: true, nonCode: [], scope: 'changed', reuse: true, fullEvery: 5 },
  // promote: 'now' has the agent turn a correction into a check in the same session; 'later' logs it to .potato/backlog/.
  // block: an open correction holds the agent at the Stop gate. Always so in strict mode and in a loop.
  ratchet: { promote: 'now', block: false },
  guard: { allow: [], exclude: [], protected: [], tests: [], dependencies: 'ask' },
  prose: { files: ['CLAUDE.md', 'AGENTS.md', '.claude/CLAUDE.md'], budget: 200 },
  review: { suggestAtLines: 400 },
  report: { required: true },
  shrink: { enabled: true, maxChars: 8000 },
  map: { enabled: true, maxLines: 24 },
  // The research-challenge-build-audit loop. 0 = no limit. maxCost is measured by the indestructible
  // driver only, which will not run without one.
  loop: { maxCycles: 0, maxCost: 0, maxRedCycles: 2 },
  // Test-first: session start says to name the seams, the gate refuses a logic change with no test change,
  // and the loop names its seams before it researches. confirm: the agent also waits for the human's yes to the
  // seams in an ordinary session.
  tdd: { enabled: true, confirm: false },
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

// The hook's own input, kept so emit() can say which session an injection belongs to.
let seen = null;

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
        seen = data.trim() ? JSON.parse(data) : {};
      } catch {
        seen = {};
      }
      resolve(seen);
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

// The git working tree `dir` lies in: { top, common, made }. `common` is the repository its worktrees share, and
// `made` is when a linked worktree was added (null for any other tree). Read from the files git keeps, not by
// running git, because every hook asks.
function workTree(dir) {
  for (let top = path.resolve(dir); ; top = path.dirname(top)) {
    const dot = path.join(top, '.git');
    try {
      let common = dot;
      let made = null;
      if (fs.statSync(dot).isFile()) {
        common = path.resolve(top, fs.readFileSync(dot, 'utf8').replace(/^gitdir:/, '').trim());
        const link = path.join(common, 'commondir'); // a submodule has none: it is a repository of its own
        if (fs.existsSync(link)) {
          made = fs.statSync(link).mtimeMs;
          common = path.resolve(common, fs.readFileSync(link, 'utf8').trim());
        }
      }
      return { top, common: fs.realpathSync.native(common), made };
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return null;
    }
    if (path.dirname(top) === top) return null;
  }
}

// The project a hook works on. Claude Code keeps CLAUDE_PROJECT_DIR where the session started, also after Claude
// enters another worktree, and only `start` (the hook's cwd, or the file being edited) follows. So the project
// directory decides, except when `start` is in another worktree of the same repository: that is the same project
// checked out twice, and the work is there. A subfolder is the same tree, and a submodule or some other repository
// is not this project; visiting one with cd must not swap this project's checks for its own.
function findRoot(start, project = process.env.CLAUDE_PROJECT_DIR) {
  const first = path.resolve(project || start || process.cwd());
  let root = first;
  while (!fs.existsSync(path.join(root, '.potato')) && !fs.existsSync(path.join(root, '.git'))) {
    if (path.dirname(root) === root) {
      root = first;
      break;
    }
    root = path.dirname(root);
  }
  const there = project && start ? workTree(start) : null;
  const here = there && workTree(root);
  if (!here || here.common !== there.common || fs.realpathSync.native(here.top) === fs.realpathSync.native(there.top)) return root;
  // potato set up in a subdirectory is in the same subdirectory over there.
  const same = path.join(there.top, path.relative(here.top, root));
  return fs.existsSync(same) ? same : there.top;
}

// Where the session started, whichever worktree Claude is in now.
const homeRoot = (root) => (process.env.CLAUDE_PROJECT_DIR ? findRoot(process.env.CLAUDE_PROJECT_DIR) : root);

// The repository's main checkout, for what belongs to the project and not to one worktree of it.
function mainRoot(root) {
  const t = workTree(root);
  return t && t.made !== null && path.basename(t.common) === '.git' ? path.join(path.dirname(t.common), path.relative(t.top, root)) : root;
}

function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

function stateDir(root) {
  const key = crypto.createHash('sha1').update(root).digest('hex').slice(0, 16);
  const own = process.env.POTATO_STATE_DIR;
  // One directory for the project, but a session's state is per tree: two worktrees must not share a baseline.
  if (own) return mainRoot(root) === root ? own : path.join(own, 'worktrees', key);
  const base = configDir();
  return path.join(base, 'potato', 'projects', key);
}

// The state directories on this machine, this project's among them. A worktree is often gone before a session ever
// starts in it, so whoever clears out old state has to look further than its own.
function stateDirs(root) {
  const dir = stateDir(root);
  const beside = process.env.POTATO_STATE_DIR ? path.join(dir, 'worktrees') : path.dirname(dir);
  try {
    return [...new Set([dir, ...fs.readdirSync(beside).map((n) => path.join(beside, n))])];
  } catch {
    return [dir];
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Local state holds prompts, commands and their output, so only this account may read it. Windows has no such modes;
// there the user's profile folder keeps other accounts out.
const PRIVATE = 0o600;

function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function writePrivate(file, text) {
  privateDir(path.dirname(file));
  fs.writeFileSync(file, text, { mode: PRIVATE });
}

function appendPrivate(file, text) {
  privateDir(path.dirname(file));
  fs.appendFileSync(file, text, { mode: PRIVATE });
}

// A mode given when writing does not change what exists, and earlier versions left state readable by every account.
function lock(file, mode, stat) {
  try {
    if (process.platform !== 'win32' && (stat || fs.statSync(file)).mode & 0o077) fs.chmodSync(file, mode);
  } catch {
    // Not there, or not ours to change.
  }
}

// Run at session start on a state directory: once its folders are closed, what is in them cannot be reached. A
// directory named in POTATO_STATE_DIR may hold other things, so only what potato puts there is touched.
function lockState(dir) {
  if (dir !== process.env.POTATO_STATE_DIR) lock(dir, 0o700);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    if (/^(?:sessions|open|logs|worktrees)$/.test(n)) lock(path.join(dir, n), 0o700);
    else if (/^(?:events\.jsonl|doctor\.json|notion\.json|loop\.[\w.]+)$/.test(n)) lock(path.join(dir, n), PRIVATE);
  }
}

// `shared` is for files in the repository, which keep the modes git and teammates expect.
function writeJson(file, value, shared) {
  if (shared) fs.mkdirSync(path.dirname(file), { recursive: true });
  else privateDir(path.dirname(file));
  replaceFile(file, JSON.stringify(value, null, 2) + '\n', shared ? undefined : PRIVATE);
}

function replaceFile(file, text, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode });
  // Windows refuses to replace a file while another process has it open, and hooks read each other's
  // state all the time. The reader is gone within a millisecond, so try again instead of crashing.
  // The pause is a short spin of random length: a timed sleep wakes on the same system tick as a
  // polling reader and collides with it again and again (measured: seconds, against 3 ms this way).
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (attempt >= 400 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      const until = performance.now() + 0.2 + Math.random() * 2;
      while (performance.now() < until);
    }
  }
}

const SECTIONS = ['gate', 'ratchet', 'guard', 'prose', 'review', 'report', 'shrink', 'map', 'loop', 'tdd'];
const LISTS = { gate: ['nonCode'], guard: ['allow', 'exclude', 'protected', 'tests'], prose: ['files'] };
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// The project's settings over the defaults. Never throws. Whatever cannot be used (a file that cannot be read or
// parsed, a section, list or flag of the wrong shape, an unknown mode) falls back to the default for that part only,
// and is named in `cfg.error`. Callers answering to a human must surface it: the settings they asked for are
// not the ones in force.
function loadConfig(root) {
  const file = path.join(root, '.potato', 'config.json');
  const problems = [];
  let user = {};
  let text = null;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') problems.push(`cannot be read (${e.code || e.message})`);
  }
  if (text !== null) {
    try {
      user = rules.parseRules(text); // the same reader as rules.json: a byte-order mark is not part of the JSON
    } catch (e) {
      problems.push(`is not valid JSON (${e.message})`);
    }
  }
  if (!isObject(user)) {
    if (!problems.length) problems.push('is not a JSON object');
    user = {};
  }
  user = { ...user };
  if (user.mode !== undefined && !MODES.includes(user.mode)) {
    problems.push(`"mode" ${JSON.stringify(user.mode)} is not one of ${MODES.join(', ')}`);
    delete user.mode;
  }
  // Lists of checks. extraChecks was always concatenated, so one check object on its own there is a list of one.
  // A lone object in `checks` or `onEdit` used to be ignored (auto-detection ran), so it is named and set aside.
  for (const k of ['checks', 'extraChecks', 'onEdit']) {
    let v = user[k];
    if (v === undefined || v === null) continue;
    if (k === 'extraChecks' && isObject(v)) v = [v];
    if (!Array.isArray(v)) {
      problems.push(`"${k}" is not a list of checks`);
      delete user[k];
      continue;
    }
    // An entry with no command runs nothing; dropping it quietly would drop a check the project asked for.
    v.forEach((c, i) => {
      if (!isObject(c) || typeof c.run !== 'string' || !c.run.trim()) problems.push(`"${k}" entry ${i + 1} has no "run" command`);
    });
    user[k] = v.filter((c) => isObject(c) && typeof c.run === 'string' && c.run.trim());
  }
  user = { ...user };
  for (const k of SECTIONS) {
    if (user[k] === undefined) continue;
    if (!isObject(user[k])) {
      problems.push(`"${k}" is not an object`);
      delete user[k];
      continue;
    }
    // Lists of paths and ids. One string is a list of one; anything else would be skipped or crash a hook.
    const section = { ...user[k] };
    for (const f of LISTS[k] || []) {
      const v = section[f];
      if (v === undefined || (Array.isArray(v) && v.every((x) => typeof x === 'string'))) continue;
      if (typeof v === 'string') section[f] = [v];
      else {
        problems.push(`"${k}.${f}" is not a list`);
        delete section[f];
      }
    }
    // The string "false" is truthy, and would turn on what it asks to leave off.
    for (const f of Object.keys(DEFAULTS[k])) {
      if (typeof DEFAULTS[k][f] !== 'boolean' || section[f] === undefined || typeof section[f] === 'boolean') continue;
      problems.push(`"${k}.${f}" is not true or false`);
      delete section[f];
    }
    user[k] = section;
  }
  const error = problems.length ? `.potato/config.json: ${problems.join('; ')}` : null;
  const cfg = { ...DEFAULTS, ...user };
  for (const k of SECTIONS) cfg[k] = { ...DEFAULTS[k], ...(user[k] || {}) };
  cfg.guard.protected = PROTECTED.concat(cfg.guard.protected || []);
  cfg.guard.tests = TESTS.concat(cfg.guard.tests || []);
  cfg.gate.nonCode = NON_CODE.concat(cfg.gate.nonCode || []);
  cfg.error = error;
  return cfg;
}

// Claude Code puts the Notion token in every hook's environment, and whatever a hook starts inherits that: the
// project's checks, git, `claude -p`. It is taken out as this file loads, before anything can be started, and kept
// here for the one process that sends the summary. Only the token goes; checks need the rest of the environment.
// Names are compared without case because Windows treats them so.
const TOKEN = 'CLAUDE_PLUGIN_OPTION_NOTION_TOKEN';
let token = '';
for (const k of Object.keys(process.env)) {
  if (k.toUpperCase() !== TOKEN) continue;
  token = token || String(process.env[k]).trim();
  delete process.env[k];
}

const notionToken = () => token;
// The environment for the process that sends the summary, and for no other.
const senderEnv = () => ({ ...process.env, [TOKEN]: token });

// Every option but the token, which is notionToken().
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

// What belongs to the session and not to the tree: a mode set or a prompt given in one worktree holds in all.
const shared = (s) => ({ mode: s.mode, prompt: s.prompt, prompts: s.prompts, noTests: s.noTests });

function loadSession(root, sid) {
  const state = readJson(sessionFile(root, sid), null);
  const first = state && state.home ? readJson(sessionFile(state.home, sid), null) : null;
  return first ? { ...state, ...shared(first) } : state;
}

// After the human set a mode or gave a prompt while Claude is in another worktree.
function shareSession(sid, state) {
  if (state.home) saveSession(state.home, sid, { blocks: 0, ...loadSession(state.home, sid), ...shared(state) });
}

function saveSession(root, sid, state) {
  writeJson(sessionFile(root, sid), state);
}

// A per-session file beside the state, for records that are appended rather than rewritten.
function sidecar(root, sid, ext) {
  return path.join(stateDir(root), 'sessions', `${safeId(sid)}.${ext}`);
}

function touchedFile(root, sid) {
  return sidecar(root, sid, 'touched');
}

// Append-only so parallel PostToolUse hooks never clobber each other.
function recordTouched(root, sid, rel) {
  appendPrivate(touchedFile(root, sid), rel + '\n');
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
    appendPrivate(path.join(stateDir(root), 'events.jsonl'), JSON.stringify({ t: new Date().toISOString(), ...event }) + '\n');
  } catch {
    // Telemetry is best effort; never fail a hook over it.
  }
}

function readEvents(root) {
  let text;
  try {
    text = fs.readFileSync(path.join(stateDir(root), 'events.jsonl'), 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return []; // the empty last line, or a line cut short by a crash
    }
  });
}

// Drops events older than `days`, and lines cut short by a crash. Entries are appended in time order, so a file
// whose first entry is young enough is left alone. If another session appended meanwhile, the next start does it.
function pruneEvents(dir, days) {
  const file = path.join(dir, 'events.jsonl');
  const cutoff = Date.now() - days * 86400000;
  const recent = (line) => {
    try {
      return Date.parse(JSON.parse(line).t) >= cutoff;
    } catch {
      return false;
    }
  };
  try {
    const before = fs.readFileSync(file);
    const lines = before.toString('utf8').split('\n').filter(Boolean);
    if (!lines.length || recent(lines[0])) return;
    if (fs.statSync(file).size !== before.length) return;
    replaceFile(file, lines.filter(recent).map((l) => l + '\n').join(''), PRIVATE);
  } catch {
    // No events yet, or raced with another session.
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
      const stat = fs.statSync(f);
      if (stat.mtimeMs < cutoff) fs.rmSync(f, { force: true });
      else lock(f, PRIVATE, stat);
    } catch {
      // Raced with another session; ignore.
    }
  }
}

// Characters of this output that the model reads (the human-only systemMessage is not counted).
function modelChars(obj) {
  const h = obj.hookSpecificOutput || {};
  let n = typeof h.additionalContext === 'string' ? h.additionalContext.length : 0;
  if (obj.decision === 'block' && typeof obj.reason === 'string') n += obj.reason.length;
  if (h.permissionDecision === 'deny' && typeof h.permissionDecisionReason === 'string') n += h.permissionDecisionReason.length;
  return n;
}

// What potato itself put into the model's context this session, and what it kept out. One appended line each,
// in a small per-session file, so the status line can add it up on every refresh.
function count(root, sid, entry) {
  try {
    appendPrivate(sidecar(root, sid, 'usage'), JSON.stringify(entry) + '\n');
  } catch {
    // Accounting is best effort; never fail a hook over it.
  }
}

// { chars, saved, reused, hooks: { name: { chars, n } } } for one session.
function usage(root, sid) {
  const out = { chars: 0, saved: 0, reused: 0, hooks: {} };
  let rows;
  try {
    rows = fs.readFileSync(sidecar(root, sid, 'usage'), 'utf8').split('\n').filter(Boolean);
  } catch {
    return out;
  }
  for (const row of rows) {
    let e;
    try {
      e = JSON.parse(row);
    } catch {
      continue; // a line cut short by a crash
    }
    out.saved += e.saved || 0;
    out.reused += e.reused || 0;
    if (!e.chars) continue;
    out.chars += e.chars;
    const h = (out.hooks[e.hook] = out.hooks[e.hook] || { chars: 0, n: 0 });
    h.chars += e.chars;
    h.n += 1;
  }
  return out;
}

// Everything a hook says goes through here, so what potato costs in context is on record (`potato doctor --tokens`).
function emit(obj) {
  process.stdout.write(JSON.stringify(obj));
  const chars = modelChars(obj);
  if (chars && seen) count(findRoot(seen.cwd), seen.session_id || 'none', { hook: path.basename(process.argv[1] || 'hook', '.js').replace(/^potato-/, ''), chars });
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
  workTree,
  findRoot,
  homeRoot,
  mainRoot,
  configDir,
  stateDir,
  stateDirs,
  readJson,
  writeJson,
  privateDir,
  writePrivate,
  appendPrivate,
  lock,
  lockState,
  loadConfig,
  userOption,
  notionToken,
  senderEnv,
  defaultMode,
  loadSession,
  saveSession,
  shared,
  shareSession,
  sidecar,
  recordTouched,
  readTouched,
  logEvent,
  readEvents,
  prune,
  pruneEvents,
  count,
  usage,
  emit,
  emitContext,
  relTo,
  run,
};
