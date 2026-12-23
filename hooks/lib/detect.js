'use strict';
// Find the project's own checks. Potato never invents a toolchain: it runs what the repo already has.

const fs = require('fs');
const path = require('path');
const { parseJson } = require('./rules');

const SKIP_DIRS = new Set(['node_modules', 'vendor', 'target', 'dist', 'build', 'out', 'venv', 'coverage']);
const JS_EXT = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts'];
const KIND_ORDER = { lint: 0, types: 1, test: 2, verify: 3 };

function exists(...p) {
  return fs.existsSync(path.join(...p));
}

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function onPath(bin) {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const e of exts) if (exists(dir, bin + e)) return path.join(dir, bin + e);
  }
  return null;
}

function q(s) {
  return /^[A-Za-z0-9_./:@=-]+$/.test(s) ? s : `"${s.replace(/(["\\$`])/g, '\\$1')}"`;
}

function hasGlobbed(dir, re) {
  try {
    return fs.readdirSync(dir).some((n) => re.test(n));
  } catch {
    return false;
  }
}

function packageManager(dir) {
  if (exists(dir, 'pnpm-lock.yaml')) return 'pnpm';
  if (exists(dir, 'yarn.lock')) return 'yarn';
  return exists(dir, 'bun.lockb') || exists(dir, 'bun.lock') ? 'bun' : 'npm';
}

// The package scripts that are this project's lint, types and test checks, by kind.
function scriptNames(scripts) {
  return {
    lint: scripts.lint ? 'lint' : undefined,
    types: ['typecheck', 'type-check', 'check-types', 'types', 'tsc'].find((s) => scripts[s]),
    test: scripts.test && !/no test specified/.test(scripts.test) ? 'test' : undefined,
  };
}

// given: read this instead of the package.json on disk.
function detectJs(dir, given) {
  if (!exists(dir, 'package.json')) return null;
  let pkg = given;
  try {
    pkg = pkg || parseJson(read(path.join(dir, 'package.json')));
  } catch {
    pkg = {};
  }
  const scripts = pkg.scripts || {};
  const pm = packageManager(dir);
  const bin = (name) => {
    const p = path.join(dir, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
    return fs.existsSync(p) ? p : null;
  };
  const eslintCfg = hasGlobbed(dir, /^(\.eslintrc(\..+)?|eslint\.config\.[cm]?[jt]s)$/) || !!pkg.eslintConfig;
  const biomeCfg = exists(dir, 'biome.json') || exists(dir, 'biome.jsonc');
  const checks = [];
  const onEdit = [];
  const gaps = [];

  const eslintScoped = eslintCfg && bin('eslint') ? { scoped: 'npx --no-install eslint {files}', scopedExts: JS_EXT } : {};
  if (scripts.lint) checks.push({ name: 'lint', kind: 'lint', run: `${pm} run lint`, ...(/\beslint\b/.test(scripts.lint) ? eslintScoped : {}) });
  else if (eslintCfg && bin('eslint')) checks.push({ name: 'eslint', kind: 'lint', run: 'npx --no-install eslint .', ...eslintScoped });
  else if (biomeCfg && bin('biome')) checks.push({ name: 'biome', kind: 'lint', run: 'npx --no-install biome lint .' });
  else gaps.push('no JS/TS linter (add ESLint or Biome and a "lint" script)');

  if (eslintCfg && bin('eslint')) onEdit.push({ name: 'eslint', exts: JS_EXT, argv: [bin('eslint')] });
  else if (biomeCfg && bin('biome')) onEdit.push({ name: 'biome', exts: JS_EXT, argv: [bin('biome'), 'lint'] });

  const { types: tscript, test } = scriptNames(scripts);
  if (tscript) checks.push({ name: 'types', kind: 'types', run: `${pm} run ${tscript}` });
  else if (exists(dir, 'tsconfig.json') && bin('tsc'))
    checks.push({ name: 'tsc', kind: 'types', run: 'npx --no-install tsc --noEmit' });
  else if (exists(dir, 'tsconfig.json')) gaps.push('tsconfig.json present but no typecheck script');
  else gaps.push('no static types for JS (TypeScript would move mistakes up the pyramid)');

  if (test) {
    // Each runner's own way of running only what a change touches.
    const scoped = /\bvitest\b/.test(scripts.test)
      ? 'npx --no-install vitest related --run --passWithNoTests {files}'
      : /\bjest\b/.test(scripts.test)
        ? 'npx --no-install jest --passWithNoTests --findRelatedTests {files}'
        : /\bnode\s+--test\b/.test(scripts.test)
          ? 'node --test {tests}'
          : null;
    checks.push({ name: 'test', kind: 'test', run: pm === 'npm' ? 'npm test --silent' : `${pm} run test`, ...(scoped ? { scoped, scopedExts: JS_EXT } : {}) });
  }
  else gaps.push('no "test" script in package.json');

  return { stack: 'js', checks, onEdit, gaps };
}

function detectPython(dir) {
  const markers = ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'ruff.toml', '.ruff.toml'];
  if (!markers.some((m) => exists(dir, m))) return null;
  const pyproject = read(path.join(dir, 'pyproject.toml'));
  const setupCfg = read(path.join(dir, 'setup.cfg'));
  const bin = (name) => {
    for (const v of ['.venv', 'venv']) {
      const p = path.join(dir, v, process.platform === 'win32' ? 'Scripts' : 'bin', name);
      if (fs.existsSync(p)) return p;
    }
    return onPath(name);
  };
  // What gets written into a command line: relative for a project venv, bare name for PATH.
  const cmd = (name) => {
    const p = bin(name);
    return p && p.startsWith(dir + path.sep) ? q(path.relative(dir, p)) : name;
  };
  const checks = [];
  const onEdit = [];
  const gaps = [];

  // Only gate on ruff where the project has adopted it; a ruff that merely happens to be on PATH is not the repo's check.
  const requirements = ['requirements.txt', 'requirements-dev.txt', 'dev-requirements.txt'].map((f) => read(path.join(dir, f))).join('\n');
  const usesRuff = exists(dir, 'ruff.toml') || exists(dir, '.ruff.toml') || /\bruff\b/.test(pyproject) || /^ruff\b/m.test(requirements) || ['.venv', 'venv'].some((v) => exists(dir, v, 'bin', 'ruff') || exists(dir, v, 'Scripts', 'ruff.exe'));
  const ruff = usesRuff ? bin('ruff') : null;
  if (ruff) {
    checks.push({ name: 'ruff', kind: 'lint', run: `${cmd('ruff')} check .`, scoped: `${cmd('ruff')} check {files}`, scopedExts: ['.py', '.pyi'] });
    onEdit.push({ name: 'ruff', exts: ['.py', '.pyi'], argv: [ruff, 'check', '--quiet'] });
  } else {
    gaps.push('no Python linter configured (add ruff to the project)');
  }

  const mypyCfg = exists(dir, 'mypy.ini') || exists(dir, '.mypy.ini') || /\[tool\.mypy\]/.test(pyproject) || /\[mypy\]/.test(setupCfg);
  const pyrightCfg = exists(dir, 'pyrightconfig.json') || /\[tool\.pyright\]/.test(pyproject);
  if (mypyCfg && bin('mypy')) checks.push({ name: 'mypy', kind: 'types', run: `${cmd('mypy')} .` });
  else if (pyrightCfg && bin('pyright')) checks.push({ name: 'pyright', kind: 'types', run: cmd('pyright') });
  else gaps.push('no Python type checker configured (mypy or pyright)');

  const pytestCfg = exists(dir, 'pytest.ini') || /\[tool\.pytest/.test(pyproject) || exists(dir, 'tests') || exists(dir, 'test');
  if (pytestCfg && bin('pytest')) checks.push({ name: 'pytest', kind: 'test', run: `${cmd('pytest')} -q`, scoped: `${cmd('pytest')} -q {tests}`, scopedExts: ['.py'], okExit: [0, 5] });
  else gaps.push('no pytest suite found');

  return { stack: 'python', checks, onEdit, gaps };
}

function detectGo(dir) {
  if (!exists(dir, 'go.mod') || !onPath('go')) return null;
  const checks = [{ name: 'go vet', kind: 'lint', run: 'go vet ./...', scoped: 'go vet {dirs}', scopedExts: ['.go'] }];
  if (hasGlobbed(dir, /^\.golangci\.ya?ml$/) && onPath('golangci-lint'))
    checks.push({ name: 'golangci-lint', kind: 'lint', run: 'golangci-lint run' });
  checks.push({ name: 'go build', kind: 'types', run: 'go build ./...' });
  checks.push({ name: 'go test', kind: 'test', run: 'go test ./...', scoped: 'go test {dirs}', scopedExts: ['.go'] });
  return { stack: 'go', checks, onEdit: [{ name: 'go vet', exts: ['.go'], argv: ['go', 'vet'], pkgDir: true }], gaps: [] };
}

function detectRust(dir) {
  if (!exists(dir, 'Cargo.toml') || !onPath('cargo')) return null;
  const checks = [];
  if (onPath('cargo-clippy')) checks.push({ name: 'clippy', kind: 'lint', run: 'cargo clippy --all-targets --quiet -- -D warnings' });
  checks.push({ name: 'cargo check', kind: 'types', run: 'cargo check --all-targets --quiet' });
  checks.push({ name: 'cargo test', kind: 'test', run: 'cargo test --quiet' });
  return { stack: 'rust', checks, onEdit: [], gaps: onPath('cargo-clippy') ? [] : ['clippy not installed'] };
}

const DETECTORS = { js: detectJs, python: detectPython, go: detectGo, rust: detectRust };

function subdirs(root) {
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !SKIP_DIRS.has(d.name))
      .map((d) => d.name)
      .slice(0, 60);
  } catch {
    return [];
  }
}

// Root first; for a stack the root does not own, look one level down (frontend/, backend/, ...).
function autodetect(root) {
  const found = [];
  for (const fn of Object.values(DETECTORS)) {
    const atRoot = fn(root);
    if (atRoot && atRoot.checks.length) {
      found.push({ ...atRoot, dir: '.' });
      continue;
    }
    // A root manifest with nothing to run (a bare workspace package.json) must not hide the packages below it.
    const below = [];
    for (const d of subdirs(root)) {
      const r = fn(path.join(root, d));
      if (r) below.push({ ...r, dir: d });
    }
    if (below.length) found.push(...below);
    else if (atRoot) found.push({ ...atRoot, dir: '.' });
  }
  const checks = [];
  const onEdit = [];
  const gaps = [];
  for (const f of found) {
    const tag = f.dir === '.' ? '' : `${f.dir}: `;
    for (const c of f.checks) checks.push({ ...c, name: tag + c.name, cwd: f.dir });
    for (const e of f.onEdit) onEdit.push({ ...e, cwd: f.dir });
    for (const g of f.gaps) gaps.push(tag + g);
  }
  return { stacks: [...new Set(found.map((f) => f.stack))], checks, onEdit, gaps };
}

function resolve(root, cfg) {
  const auto = autodetect(root);
  let checks = Array.isArray(cfg.checks) ? cfg.checks : auto.checks;
  checks = checks
    .concat(cfg.extraChecks || [])
    .filter((c) => c && typeof c.run === 'string' && c.run.trim())
    .map((c) => ({ kind: 'verify', cwd: '.', ...c, name: c.name || c.run }));
  checks.sort((a, b) => (KIND_ORDER[a.kind] ?? 3) - (KIND_ORDER[b.kind] ?? 3));
  const onEdit = Array.isArray(cfg.onEdit) ? cfg.onEdit.map((e) => ({ cwd: '.', ...e })) : auto.onEdit;
  const gaps = Array.isArray(cfg.checks) ? [] : auto.gaps.slice();
  if (!checks.length) gaps.unshift('no checks detected: run /potato:init to wire up lint, types and tests');
  else {
    if (!checks.some((c) => c.kind === 'test')) gaps.push('no test command in the gate');
    if (!checks.some((c) => c.kind === 'verify')) gaps.push('no runtime verification command (e2e, smoke run, property test)');
  }
  return { stacks: auto.stacks, checks, onEdit, gaps: [...new Set(gaps)], pinned: Array.isArray(cfg.checks) };
}

module.exports = { autodetect, detectJs, scriptNames, packageManager, resolve, onPath, q, JS_EXT };
