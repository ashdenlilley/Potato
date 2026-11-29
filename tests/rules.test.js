'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../hooks/lib/rules');
const fs = require('fs');
const path = require('path');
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

test('suppressions are found per language; look-alikes in other languages and in prose are not', () => {
  const ids = (t, rel) => rules.suppressionsIn(t, rel).map((s) => s.id);
  assert.deepEqual(ids('// @ts-ignore', 'a.ts'), ['ts-ignore']);
  assert.deepEqual(ids('// @ts-nocheck', 'a.ts'), ['ts-nocheck']);
  assert.deepEqual(ids('// eslint-disable-next-line no-console', 'a.js'), ['eslint-disable']);
  assert.deepEqual(ids('/* eslint-disable */', 'a.js'), ['eslint-disable-file']);
  assert.deepEqual(ids('x = 1  # type: ignore[arg-type]', 'a.py'), ['type-ignore']);
  assert.deepEqual(ids('it.skip("works", () => {})', 'a.test.ts'), ['js-skip']);
  assert.deepEqual(ids('#[allow(dead_code)]', 'a.rs'), ['rust-allow']);
  assert.deepEqual(ids('model.fit(X, y)', 'train.py'), [], 'sklearn fit is not a focused test');
  assert.deepEqual(ids('let x = it.skip(1);', 'iter.rs'), [], 'a Rust iterator named it');
  assert.deepEqual(ids('outfit(1); this.it.skip(2)', 'a.js'), []);
  assert.deepEqual(ids('items.iter().skip(1).collect()', 'a.rs'), []);
  assert.deepEqual(ids('use eslint-disable sparingly', 'docs/guide.md'), []);
  assert.deepEqual(rules.suppressionsIn('// @ts-ignore', 'a.ts', ['ts-ignore']), []);
});

test('new suppressions are counted against the base, so touching or moving a marked line is not adding one', () => {
  const p = project({ 'src/a.js': 'run(); // eslint-disable-line no-console\nconst b = 1;\n', 'src/old.ts': '// @ts-ignore\nexport const x: number = y;\n' });
  write(p.dir, { 'src/a.js': 'runAll(); // eslint-disable-line no-console\nconst b = 2;\n' });
  assert.deepEqual(rules.newSuppressions(p.dir, 'src/a.js'), []);
  write(p.dir, { 'src/a.js': 'runAll(); // eslint-disable-line no-console\n++i; go(); // eslint-disable-line\n' });
  const hits = rules.newSuppressions(p.dir, 'src/a.js');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 2, 'a line starting with ++ is content, not a diff header');
  write(p.dir, { 'src/a.js': '/* eslint-disable */\nrunAll();\n' });
  assert.equal(rules.newSuppressions(p.dir, 'src/a.js').length, 1, 'widening a line suppression to the whole file is new');
  fs.renameSync(path.join(p.dir, 'src/old.ts'), path.join(p.dir, 'src/moved.ts'));
  assert.deepEqual(rules.newSuppressions(p.dir, 'src/moved.ts', { from: 'src/old.ts' }), []);
});

test('a malformed glob matches nothing instead of throwing', () => {
  assert.equal(rules.matchGlob('src/a.ts', 'src/**/*.{ts'), true, 'an unclosed brace is closed for the author');
  assert.equal(rules.matchAny('src/a.ts', ['[', 'src/**']), true);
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
