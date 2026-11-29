'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../hooks/lib/rules');
const { project, write } = require('./helpers');

test('globs: **, *, braces, and bare names match by basename', () => {
  assert.ok(rules.matchGlob('src/a/b.tsx', 'src/**/*.tsx'));
  assert.ok(rules.matchGlob('src/b.tsx', 'src/**/*.tsx'));
  assert.ok(!rules.matchGlob('lib/b.tsx', 'src/**/*.tsx'));
  assert.ok(rules.matchGlob('a/b.ts', '**/*.{ts,tsx}'));
  assert.ok(!rules.matchGlob('a/b.js', '**/*.{ts,tsx}'));
  assert.ok(rules.matchGlob('packages/web/tsconfig.build.json', 'tsconfig*.json'));
  assert.ok(rules.matchGlob('.github/workflows/ci.yml', '.github/workflows/**'));
  assert.ok(!rules.matchGlob('src/x.ts', '*.json'));
});

test('suppressions are found, but iterator .skip() and prose are not', () => {
  const ids = (t) => rules.suppressionsIn(t).map((s) => s.id);
  assert.deepEqual(ids('// @ts-ignore'), ['ts-ignore']);
  assert.deepEqual(ids('x = 1  # type: ignore[arg-type]'), ['type-ignore']);
  assert.deepEqual(ids('it.skip("works", () => {})'), ['js-skip']);
  assert.deepEqual(ids('#[allow(dead_code)]'), ['rust-allow']);
  assert.deepEqual(ids('items.iter().skip(1).collect()'), []);
  assert.deepEqual(rules.suppressionsIn('// @ts-ignore', ['ts-ignore']), []);
  assert.equal(rules.scanSuppressions([{ n: 1, text: 'use eslint-disable sparingly' }], 'docs/guide.md').length, 0);
  assert.equal(rules.scanSuppressions([{ n: 1, text: '/* eslint-disable */' }], 'src/a.js').length, 1);
});

test('rules fire only on lines added since the base: old violations are backlog, new ones are stopped', () => {
  const p = project({
    'src/old.js': 'setTimeout(fix, 0);\nconst a = 1;\n',
    '.potato/rules.json': JSON.stringify({
      rules: [{ id: 'no-timer', pattern: 'setTimeout\\(', paths: ['src/**'], except: ['src/vendor/**'], message: 'Do not paper over ordering with timers.' }],
    }),
  });
  write(p.dir, { 'src/old.js': 'setTimeout(fix, 0);\nconst a = 2;\n', 'src/new.js': 'setTimeout(x, 1);\n', 'src/vendor/v.js': 'setTimeout(x, 1);\n' });
  const added = rules.scanFiles(p.dir, ['src/old.js', 'src/new.js', 'src/vendor/v.js'], { mode: 'added' });
  assert.deepEqual(added.hits.map((h) => `${h.file}:${h.line}`), ['src/new.js:1']);
  const all = rules.scanFiles(p.dir, ['src/old.js', 'src/new.js'], { mode: 'all' });
  assert.equal(all.hits.length, 2);
  assert.match(rules.formatHits(added.hits), /\[no-timer\] Do not paper over/);
});

test('a broken rules file is reported, not fatal', () => {
  const p = project({ '.potato/rules.json': JSON.stringify({ rules: [{ id: 'bad', pattern: '(', message: 'x' }] }) });
  const r = rules.loadRules(p.dir);
  assert.equal(r.rules.length, 0);
  assert.match(r.error, /bad/);
});
