'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../hooks/lib/rules');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, project, write, sh, cli, gitConfig } = require('./helpers');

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

const TIMER_RULES = JSON.stringify({ rules: [{ id: 'no-timer', pattern: 'setTimeout\\(', message: 'Do not paper over ordering with timers.' }] });
const OLD = 'run(); // eslint-disable-line no-console\nsetTimeout(fix, 0);\nconst a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nconst e = 5;\nconst f = 6;\n';
const commit = (dir) => sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'change']);

test('CI runner: a moved file is compared with where it came from, so only its new lines count', () => {
  const p = project({ 'src/a.js': OLD, '.potato/rules.json': TIMER_RULES });
  const base = sh(p.dir, 'git', ['rev-parse', 'HEAD']).trim();
  sh(p.dir, 'git', ['mv', 'src/a.js', 'src/b.js']);
  commit(p.dir);
  // With diff.renames off, as some people configure it, the rename is still found.
  const env = gitConfig(process.env, { 'diff.renames': 'false' });
  const run = () => spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'lib', 'rules.js'), '--base', base], { cwd: p.dir, encoding: 'utf8', env });
  const clean = run();
  assert.equal(clean.status, 0, clean.stderr);

  // New lines above the old ones, so a report that picked the last matching line would name the old ones.
  write(p.dir, { 'src/b.js': `go(); // eslint-disable-line\nsetTimeout(y, 1);\n${OLD}` });
  commit(p.dir);
  const red = run();
  assert.equal(red.status, 1);
  const reported = [...red.stderr.matchAll(/^(\S+:\d+) {2}\[([\w-]+)\]/gm)].map((m) => `${m[1]} ${m[2]}`).sort();
  assert.deepEqual(reported, ['src/b.js:1 no-new-suppression', 'src/b.js:2 no-timer']);
});

test('scanFiles: with the rename it is given, a moved file has no added lines; without it, every line is new', () => {
  const p = project({ 'src/a.js': OLD, '.potato/rules.json': TIMER_RULES });
  sh(p.dir, 'git', ['mv', 'src/a.js', 'src/b.js']);
  const opts = { mode: 'added', suppressions: true };
  assert.deepEqual(rules.scanFiles(p.dir, ['src/b.js'], { ...opts, renames: { 'src/b.js': 'src/a.js' } }).hits, []);
  assert.equal(rules.scanFiles(p.dir, ['src/b.js'], opts).hits.length, 2);
});

test('addedLines: a rename git does not pair (a rewrite) is all new, and the deleted side adds nothing', () => {
  const p = project({ 'src/z.js': OLD });
  sh(p.dir, 'git', ['mv', 'src/z.js', 'src/a.js']);
  write(p.dir, { 'src/a.js': 'alpha();\nbeta();\n' });
  assert.deepEqual(rules.addedLines(p.dir, 'src/a.js', 'HEAD', 'src/z.js'), [
    { n: 1, text: 'alpha();' },
    { n: 2, text: 'beta();' },
  ]);
});

test('addedLines: moved paths are literal, and only the lines of the moved file count', () => {
  const p = project({ 'pages/[id].js': OLD, 'lib/ö old.js': OLD });
  fs.mkdirSync(path.join(p.dir, 'app/[id]'), { recursive: true });
  sh(p.dir, 'git', ['mv', 'pages/[id].js', 'app/[id]/page.js']);
  write(p.dir, { 'pages/i.js': 'setTimeout(x, 1);\n' }); // matched by pages/[id].js as a pattern
  sh(p.dir, 'git', ['add', '-A']);
  assert.deepEqual(rules.addedLines(p.dir, 'app/[id]/page.js', 'HEAD', 'pages/[id].js'), []);

  // A literal path still matches a directory of that name: its files are not the moved file.
  sh(p.dir, 'git', ['mv', 'pages/i.js', 'tool']);
  commit(p.dir);
  sh(p.dir, 'git', ['mv', 'tool', 'tool.js']);
  write(p.dir, { 'tool/x.js': 'setTimeout(z, 3);\n' });
  sh(p.dir, 'git', ['add', '-A']);
  assert.deepEqual(rules.addedLines(p.dir, 'tool.js', 'HEAD', 'tool'), []);

  // A name git quotes in diff headers (non-ASCII, a space) still finds its added line.
  sh(p.dir, 'git', ['mv', 'lib/ö old.js', 'lib/ö new.js']);
  write(p.dir, { 'lib/ö new.js': `${OLD}setTimeout(y, 2);\n` });
  assert.deepEqual(rules.addedLines(p.dir, 'lib/ö new.js', 'HEAD', 'lib/ö old.js'), [{ n: 9, text: 'setTimeout(y, 2);' }]);
});

test('potato check --base: a rule does not fire on the old lines of a moved file', () => {
  const p = project({ 'src/a.js': OLD, '.potato/rules.json': TIMER_RULES });
  const base = sh(p.dir, 'git', ['rev-parse', 'HEAD']).trim();
  sh(p.dir, 'git', ['mv', 'src/a.js', 'src/b.js']);
  commit(p.dir);
  const r = cli(p, ['check', '--base', base]);
  assert.equal(r.code, 0, `${r.out}${r.err}`);
});

test('a broken rules file is reported, not fatal', () => {
  const p = project({ '.potato/rules.json': JSON.stringify({ rules: [{ id: 'bad', pattern: '(', message: 'x' }] }) });
  const r = rules.loadRules(p.dir);
  assert.equal(r.rules.length, 0);
  assert.match(r.error, /bad/);
});

const GOOD = { id: 'no-timer', pattern: 'setTimeout\\(', message: 'Do not paper over ordering with timers.' };

test('loadRules never throws, reports every shape that keeps a rule from running, and keeps the rules that can run', () => {
  const load = (content) => {
    const p = project({ '.potato/rules.json': typeof content === 'string' ? content : JSON.stringify(content) });
    return rules.loadRules(p.dir);
  };
  for (const [content, why] of [
    ['null', /"rules" array/],
    [{}, /"rules" array/],
    [{ rule: [GOOD] }, /"rules" array/],
    [{ rules: { a: GOOD } }, /"rules" array/],
    ['{"rules":[\n<<<<<<< HEAD\n]}', /rules\.json: /],
  ]) {
    const r = load(content);
    assert.deepEqual(r.rules, [], JSON.stringify(content));
    assert.match(r.error, why, JSON.stringify(content));
  }
  const mixed = load({
    rules: [null, { id: 'no-pattern', message: 'x' }, { id: 'all', pattern: 'x*' }, { id: 'odd-flags', pattern: 'a', flags: 3 }, { id: 'str-paths', pattern: 'a', paths: '*.js' }, GOOD],
  });
  assert.match(mixed.error, /str-paths: "paths" is not a list of globs/, 'a rule whose paths match nothing is a rule that never runs');
  assert.deepEqual(mixed.rules.map((r) => r.id), ['odd-flags', 'no-timer']);
  assert.match(mixed.error, /rule 1: not an object/);
  assert.match(mixed.error, /no-pattern: no "pattern"/);
  assert.match(mixed.error, /all: the pattern matches the empty string/);

  const bom = load(`\uFEFF${JSON.stringify({ rules: [GOOD] })}`);
  assert.equal(bom.error, null, 'a byte-order mark from a Windows editor is not an error');
  assert.equal(bom.rules.length, 1);
  assert.deepEqual(rules.loadRules(project().dir), { rules: [], error: null }, 'no rules file is no rules, not an error');
});

test('CI runner: guard.allow in a config.json with a byte-order mark is honoured, as the hooks honour it', () => {
  const p = project({ 'a.js': 'const a = 1;\n', '.potato/config.json': `${String.fromCharCode(0xfeff)}{"guard":{"allow":["eslint-disable"]}}\n` });
  const base = sh(p.dir, 'git', ['rev-parse', 'HEAD']).trim();
  write(p.dir, { 'a.js': 'const a = 1; // eslint-disable-line\n' });
  commit(p.dir);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'lib', 'rules.js'), '--base', base], { cwd: p.dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /clean/);
});

test('CI runner: rules that cannot be read fail the run with exit 2, even when nothing else is wrong', () => {
  const run = (content) => {
    const p = project({ 'a.js': 'const a = 1;\n', '.potato/rules.json': content });
    const base = sh(p.dir, 'git', ['rev-parse', 'HEAD']).trim();
    write(p.dir, { 'a.js': 'const a = 1;\nconst b = 2;\n' });
    commit(p.dir);
    return spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'lib', 'rules.js'), '--base', base], { cwd: p.dir, encoding: 'utf8' });
  };
  const conflict = run('{"rules":[\n<<<<<<< HEAD\n]}');
  assert.equal(conflict.status, 2, conflict.stdout);
  assert.match(conflict.stderr, /^\.potato\/rules\.json: [\s\S]*\npotato: the rules above did not run/);
  assert.equal(run(JSON.stringify({ rule: [GOOD] })).status, 2, 'a misspelt key is not "no rules"');
  assert.equal(run(JSON.stringify({ rules: [GOOD, { id: 'bad', pattern: '(' }] })).status, 2, 'one bad rule beside a good one');
  const both = run(JSON.stringify({ rules: [{ ...GOOD, pattern: 'const b' }, { id: 'bad', pattern: '(' }] }));
  assert.equal(both.status, 2, 'a hit does not hide that other rules did not run');
  assert.match(both.stderr, /a\.js:2 {2}\[no-timer\][\s\S]*bad: [\s\S]*did not run/);
  const ok = run(JSON.stringify({ rules: [GOOD] }));
  assert.equal(ok.status, 0, ok.stderr);
});

test('potato check and rule add refuse a rules file that cannot be read', () => {
  const p = project({ 'a.js': 'const a = 1;\n', '.potato/rules.json': JSON.stringify({ rule: [GOOD] }) });
  write(p.dir, { 'a.js': 'const a = 1;\nconst b = 2;\n' });
  const check = cli(p, ['check']);
  assert.notEqual(check.code, 0);
  assert.match(check.err, /\.potato\/rules\.json: must be an object with a "rules" array\nThose rules did not run/);
  const refused = cli(p, ['rule', 'add', '--id', 'no-x', '--pattern', 'xyz', '--message', 'Use the helper instead of xyz here.', '--bad', 'xyz()']);
  assert.notEqual(refused.code, 0);
  assert.match(refused.err, /will not be overwritten/);
  assert.match(fs.readFileSync(path.join(p.dir, '.potato/rules.json'), 'utf8'), /"rule":/, 'the file was left as it was');

  // Listing is read-only: it shows what runs, then says what does not.
  write(p.dir, { '.potato/rules.json': JSON.stringify({ rules: [GOOD, { id: 'bad', pattern: '(' }] }) });
  const list = cli(p, ['rule', 'list']);
  assert.match(list.out, /no-timer/);
  assert.match(list.err, /bad: [\s\S]*Those rules do not run/);
  assert.notEqual(list.code, 0);

  // A byte-order mark is read past, and the file stays one the gate and CI can read.
  write(p.dir, { '.potato/rules.json': String.fromCharCode(0xfeff) + JSON.stringify({ rules: [GOOD] }) });
  const add = cli(p, ['rule', 'add', '--id', 'no-x', '--pattern', 'xyz', '--message', 'Use the helper instead of xyz here.', '--bad', 'xyz()']);
  assert.equal(add.code, 0, add.err);
  assert.deepEqual(rules.loadRules(p.dir).rules.map((r) => r.id), ['no-timer', 'no-x']);
});
