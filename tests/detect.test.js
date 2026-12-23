'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const detect = require('../hooks/lib/detect');
const rt = require('../hooks/lib/runtime');
const { ROOT, project, write } = require('./helpers');

const plan = (p) => detect.resolve(p.dir, rt.loadConfig(p.dir));

test('JS: scripts win, the lockfile picks the package manager, missing layers are named as gaps', () => {
  const p = project({ 'package.json': JSON.stringify({ scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run' } }), 'pnpm-lock.yaml': '' });
  assert.deepEqual(plan(p).checks.map((c) => c.run), ['pnpm run lint', 'pnpm run typecheck', 'pnpm run test']);
  const bare = project({ 'package.json': JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) });
  const g = plan(bare).gaps.join('\n');
  assert.match(g, /no JS\/TS linter/);
  assert.match(g, /no "test" script/);
  // A byte-order mark from a Windows editor, which npm reads past, hides no script.
  const marked = project({ 'package.json': String.fromCharCode(0xfeff) + JSON.stringify({ scripts: { lint: 'eslint .', test: 'node --test' } }) });
  assert.deepEqual(plan(marked).checks.map((c) => c.run), ['npm run lint', 'npm test --silent']);
  assert.doesNotMatch(plan(marked).gaps.join('\n'), /no checks detected|no "test" script/);
});

test('stacks one level down are found and run in their own directory', () => {
  const p = project({ 'web/package.json': JSON.stringify({ scripts: { test: 'vitest run' } }), 'api/go.mod': 'module x\n\ngo 1.22\n' });
  const checks = plan(p).checks;
  assert.ok(checks.some((c) => c.name === 'web: test' && c.cwd === 'web'));
  if (detect.onPath('go')) assert.ok(checks.some((c) => c.name === 'api: go test' && c.cwd === 'api'));
});

test('checks run cheapest first, and configured checks replace detection', () => {
  const p = project({ 'package.json': JSON.stringify({ scripts: { test: 'x' } }) });
  write(p.dir, {
    '.potato/config.json': JSON.stringify({
      checks: [{ name: 'e2e', kind: 'verify', run: 'e' }, { name: 'unit', kind: 'test', run: 't' }, { name: 'tsc', kind: 'types', run: 'y' }, { name: 'lint', kind: 'lint', run: 'l' }],
    }),
  });
  assert.deepEqual(plan(p).checks.map((c) => c.name), ['lint', 'tsc', 'unit', 'e2e']);
});

test('an empty project says so instead of gating on nothing silently', () => {
  assert.match(plan(project()).gaps[0], /no checks detected/);
});

test('manifest: every hook script exists and hooks.json has the required wrapper', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks;
  for (const ev of ['SessionStart', 'SubagentStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd']) assert.ok(hooks[ev], ev);
  for (const groups of Object.values(hooks))
    for (const g of groups)
      for (const h of g.hooks) assert.ok(fs.existsSync(h.args[0].replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), h.args[0]);
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin/plugin.json'), 'utf8'));
  const market = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin/marketplace.json'), 'utf8'));
  assert.equal(market.plugins[0].name, plugin.name);
  // An install is keyed on the name, so only the label people see may change; the marketplace's label wins over the plugin's.
  assert.deepEqual([plugin.name, plugin.displayName, market.plugins[0].displayName], ['potato', 'Potato Gate', 'Potato Gate']);
});

test('the injected prose for every mode fits a small budget', () => {
  const instructions = require('../hooks/lib/instructions');
  const p = project();
  for (const mode of ['advise', 'gate', 'strict']) {
    const words = instructions.full(mode, p.dir, rt.loadConfig(p.dir), plan(p)).split(/\s+/).length;
    assert.ok(words < 490, `${mode}: ${words} words`);
  }
});
