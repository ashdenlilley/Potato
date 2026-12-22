'use strict';
// Files moved with a plain mv (or Move-Item), not git mv. Until `git add`, git sees a deleted tracked file
// and a new untracked one; potato pairs them on a throwaway copy of the index (git.withMoveIndex), so a
// moved file's old lines are not the agent's and a moved test is not a deleted one. The user's index and
// .git are never written.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { project, write, hook, cli, start, sh, PASS } = require('./helpers');

const RULES = JSON.stringify({ rules: [{ id: 'no-var', pattern: '\\bvar\\s', message: 'Use const or let.' }] });
const OLD = 'var legacy = 1; // eslint-disable-line no-var\nmodule.exports = legacy;\n';
const stop = (p, env) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop' }, env);
const edit = (p, rel, env) => hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.dir, rel), old_string: 'x', new_string: 'xy' } }, env);
const mv = (p, from, to) => {
  fs.mkdirSync(path.dirname(path.join(p.dir, to)), { recursive: true });
  fs.renameSync(path.join(p.dir, from), path.join(p.dir, to));
};

// What potato must leave alone: the names in .git (a split index would add a sharedindex file), every object
// (intent-to-add stores the empty blob), the index's bytes, and what git status says.
function snapshot(dir) {
  return {
    names: fs.readdirSync(path.join(dir, '.git')).sort().join(','),
    objects: fs.readdirSync(path.join(dir, '.git', 'objects'), { recursive: true }).sort().join(','),
    index: crypto.createHash('sha1').update(fs.readFileSync(path.join(dir, '.git', 'index'))).digest('hex'),
    status: sh(dir, 'git', ['status', '--porcelain', '-uall']),
  };
}

test('moves: a plain mv keeps the old lines and suppressions old, in the per-edit hook and the gate, and leaves the index alone', () => {
  const p = project({ 'src/old.js': OLD, 'pages/[id].js': OLD, '.potato/rules.json': RULES, '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  sh(p.dir, 'git', ['config', 'core.splitIndex', 'true']);
  sh(p.dir, 'git', ['update-index', '--split-index']);
  start(p);
  mv(p, 'src/old.js', 'lib/old.js');
  mv(p, 'pages/[id].js', 'routes/[id].js'); // a name that is a pattern unless pathspecs are literal
  write(p.dir, { 'lib/old.js': `${OLD}const added = 2;\n` });
  sh(p.dir, 'git', ['status', '--porcelain']); // let git refresh its own index first, so what follows is potato's doing
  const before = snapshot(p.dir);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'potato-tmp-'));
  const env = { TMP: tmp, TEMP: tmp, TMPDIR: tmp };

  assert.equal(edit(p, 'lib/old.js', env).json, null, 'the moved line is not the agent\'s');
  assert.equal(edit(p, 'routes/[id].js', env).json, null, 'nor in a file whose name has brackets');
  const gate = stop(p, env).json;
  assert.match(gate.systemMessage, /✓ unit/, 'the gate ran and is green');
  assert.doesNotMatch(JSON.stringify(gate), /no-var|no-new-suppression/, 'the old line and its old suppression are not new');
  assert.deepEqual(snapshot(p.dir), before, 'the index and .git are untouched');
  assert.deepEqual(fs.readdirSync(tmp), [], 'the temporary index is removed');

  // What the agent adds to the moved file is still named, and only that.
  write(p.dir, { 'lib/old.js': `${OLD}const added = 2;\nvar fresh = 3; // eslint-disable-line no-var\n` });
  const bad = edit(p, 'lib/old.js', env).json;
  assert.equal(bad.decision, 'block');
  assert.match(bad.reason, /lib\/old\.js:4 {2}\[no-var\]/);
  assert.doesNotMatch(bad.reason, /lib\/old\.js:1 /, 'only the new line is named');
  const red = stop(p, env).json.reason;
  assert.match(red, /lib\/old\.js:4 {2}\[no-var\]/);
  assert.match(red, /lib\/old\.js:4 {2}\[no-new-suppression\]/);
  assert.doesNotMatch(red, /lib\/old\.js:1 /);
  assert.deepEqual(fs.readdirSync(tmp), []);
});

test('moves: a new file is still all new, with no deletion or next to an unrelated one', () => {
  const p = project({ 'src/a.js': 'module.exports = 1;\n', 'docs/notes.js': 'module.exports = "a long and unrelated note";\n', '.potato/rules.json': RULES, '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  start(p);
  write(p.dir, { 'src/fresh.js': 'var legacy = 1;\n' });
  assert.match(edit(p, 'src/fresh.js').json.reason, /src\/fresh\.js:1 {2}\[no-var\]/, 'nothing deleted');
  fs.rmSync(path.join(p.dir, 'docs/notes.js'));
  assert.match(edit(p, 'src/fresh.js').json.reason, /src\/fresh\.js:1 {2}\[no-var\]/, 'a dissimilar file deleted');
  assert.match(stop(p).json.reason, /src\/fresh\.js:1 {2}\[no-var\]/);
});

test('moves: an untracked file from before the session is never paired, in the per-edit hook as in the gate', () => {
  const p = project({ 'src/old.js': OLD, '.potato/rules.json': RULES, '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  write(p.dir, { 'src/copy.js': OLD });
  start(p);
  fs.rmSync(path.join(p.dir, 'src/old.js'));
  write(p.dir, { 'src/copy.js': `${OLD}const added = 2;\n` });
  assert.match(edit(p, 'src/copy.js').json.reason, /src\/copy\.js:1 {2}\[no-var\]/);
  assert.match(stop(p).json.reason, /src\/copy\.js:1 {2}\[no-var\]/);
});

test('moves: in strict mode a test moved with a plain mv is not deleted; a test removed beside an old copy still is', () => {
  const T = 'assert.equal(a(), 1);\nassert.equal(a(), 2);\nassert.equal(a(), 3);\n';
  const cfg = JSON.stringify({ mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });

  const moved = project({ 'tests/a.test.js': T, '.potato/config.json': cfg });
  start(moved);
  mv(moved, 'tests/a.test.js', 'spec/a.test.js');
  const green = stop(moved).json;
  assert.doesNotMatch(JSON.stringify(green), /tests deleted/);
  assert.match(green.systemMessage, /✓ unit/);

  // A merge tool left a copy before the session started. It is not the session's file, so it is never
  // paired with the test the agent deletes.
  const removed = project({ 'tests/a.test.js': T, '.potato/config.json': cfg });
  write(removed.dir, { 'tests/a.test.js.orig': T });
  start(removed);
  fs.rmSync(path.join(removed.dir, 'tests/a.test.js'));
  // Nor through a new file whose name, read as a pattern, would match it.
  write(removed.dir, { 'tests/a.test.js.[o]rig': 'unrelated\n' });
  assert.match(stop(removed).json.reason, /tests deleted: tests\/a\.test\.js/);
});

test('moves: a protected file or a test moved away is still changed or deleted at its old path', () => {
  const cfg = JSON.stringify({ mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  const T = 'assert.equal(a(), 1);\nassert.equal(a(), 2);\n';

  // Moving the rules out of the way turns them all off; the new line below would then pass unseen.
  const config = project({ 'src/x.js': 'const a = 1;\n', '.potato/rules.json': RULES, '.github/workflows/ci.yml': 'on: push\n', '.potato/config.json': cfg });
  start(config);
  mv(config, '.potato/rules.json', '.potato/rules.off.json');
  mv(config, '.github/workflows/ci.yml', '.github/ci.yml.off');
  write(config.dir, { 'src/x.js': 'const a = 1;\nvar b = 2;\n' });
  assert.match(stop(config).json.reason, /check config changed: (\.potato\/rules\.json, \.github\/workflows\/ci\.yml|\.github\/workflows\/ci\.yml, \.potato\/rules\.json)/);

  // A test moved to a path that is not a test is a deleted test, whether moved by mv or by git mv.
  for (const how of ['mv', 'git mv']) {
    const tests = project({ 'tests/a.test.js': T, '.potato/config.json': cfg });
    start(tests);
    fs.mkdirSync(path.join(tests.dir, 'archive'));
    if (how === 'mv') mv(tests, 'tests/a.test.js', 'archive/a.js');
    else sh(tests.dir, 'git', ['mv', 'tests/a.test.js', 'archive/a.js']);
    assert.match(stop(tests).json.reason, /tests deleted: tests\/a\.test\.js/, how);
  }

  // A source file moved to a backup name is gone as source and left behind as a backup, as when copied and deleted.
  const backup = project({ 'src/a.js': 'module.exports = 1;\n', '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  start(backup);
  mv(backup, 'src/a.js', 'src/a.js.bak');
  const said = JSON.stringify(stop(backup).json);
  assert.match(said, /source files deleted: src\/a\.js/);
  assert.match(said, /left behind: src\/a\.js\.bak/);
});

test('moves: new files beside a move are passed to git without a command line limit', () => {
  const p = project({ 'src/old.js': OLD, '.potato/rules.json': RULES, '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  start(p);
  mv(p, 'src/old.js', 'lib/old.js');
  // About 39,000 characters of paths, more than a Windows command line holds, each path short of MAX_PATH.
  const deep = `gen/${'d'.repeat(180)}`;
  write(p.dir, Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${deep}/f${String(i).padStart(3, '0')}.txt`, `${i}\n`])));
  const gate = stop(p).json;
  assert.doesNotMatch(JSON.stringify(gate), /no-var|no-new-suppression/, 'the move is still paired');
});

test('moves: when the temporary index cannot be made, a move reads as delete plus new, as before', () => {
  const p = project({ 'src/old.js': OLD, '.potato/rules.json': RULES, '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  start(p);
  mv(p, 'src/old.js', 'lib/old.js');
  const notADir = path.join(p.state, 'not-a-dir');
  fs.writeFileSync(notADir, '');
  const env = { TMP: notADir, TEMP: notADir, TMPDIR: notADir };
  const r = stop(p, env);
  assert.match(r.json.reason, /lib\/old\.js:1 {2}\[no-var\]/, 'fails closed: the old line is held against the agent, the checks still ran');
  assert.doesNotMatch(r.stderr, /did not run|crash/i);
});

test('moves: with potato in a subdirectory, a file moved in from outside it is new', () => {
  const top = project({ 'other/old.js': OLD, 'pkg/src/b.js': OLD, 'pkg/.potato/rules.json': RULES, 'pkg/.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  const p = { ...top, dir: path.join(top.dir, 'pkg') };
  start(p);
  fs.renameSync(path.join(top.dir, 'other/old.js'), path.join(p.dir, 'src/old.js'));
  assert.match(edit(p, 'src/old.js').json.reason, /src\/old\.js:1 {2}\[no-var\]/, 'from outside the root, the file is new here');
  // Within the subdirectory, a move is paired as at the top.
  mv(p, 'src/b.js', 'lib/b.js');
  assert.equal(edit(p, 'lib/b.js').json, null);
  const reason = stop(p).json.reason;
  assert.match(reason, /src\/old\.js:1 {2}\[no-var\]/);
  assert.doesNotMatch(reason, /lib\/b\.js/);
});

test('size: a moved file counts the lines changed in it, so moving a large file does not ask for a review', () => {
  const BIG = Array.from({ length: 450 }, (_, i) => `exports.f${i} = () => ${i};`).join('\n') + '\n';
  const ONE = BIG.replace('exports.f7 = () => 7;', 'exports.f7 = () => 8;');
  const cfg = (extra) => JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }], ...(extra || {}) });
  const commit = (dir, msg, ...extra) => sh(dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', msg, ...extra]);
  const ONE_LINE = /^potato ✓ unit .*· \+1 source, \+0 test lines in 1 file/;
  // Moves src/big.js to lib/big.js, writes `after` there, and returns what the gate says.
  const moved = (how, after, opts) => {
    const o = opts || {};
    const p = project({ 'src/big.js': BIG, '.potato/config.json': cfg(o.config) });
    if (o.autocrlf) {
      sh(p.dir, 'git', ['config', 'core.autocrlf', o.autocrlf]);
      sh(p.dir, 'git', ['add', '--renormalize', '.']);
      commit(p.dir, 'line endings', '--allow-empty');
    }
    start(p);
    fs.mkdirSync(path.join(p.dir, 'lib'));
    if (how === 'plain') fs.renameSync(path.join(p.dir, 'src/big.js'), path.join(p.dir, 'lib/big.js'));
    else sh(p.dir, 'git', ['mv', 'src/big.js', 'lib/big.js']);
    write(p.dir, { 'lib/big.js': after });
    if (how === 'committed') {
      sh(p.dir, 'git', ['add', '-A']);
      commit(p.dir, 'move');
    }
    const r = stop(p).json;
    return { p, said: (r && (r.systemMessage || r.reason)) || '' };
  };

  for (const how of ['git', 'plain', 'committed']) assert.match(moved(how, ONE).said, ONE_LINE, how);
  assert.match(moved('plain', ONE.split('\n').join('\r\n'), { autocrlf: 'true' }).said, ONE_LINE, 'written with CRLF over LF');

  // A rename does not hide a rewrite: every line reordered is counted, as in place.
  const reversed = BIG.trimEnd().split('\n').reverse().join('\n') + '\n';
  assert.match(moved('git', reversed).said, /this is a large change \(\d{3} lines\)/, 'reordered after a move');
  // Lines rewritten count both ways, as git counts them: 30 changed lines are 60.
  let thirty = BIG;
  for (let i = 100; i < 130; i++) thirty = thirty.replace(`exports.f${i} = () => ${i};`, `exports.f${i} = () => ${i} + 1;`);
  assert.match(moved('git', thirty, { config: { review: { suggestAtLines: 50 } } }).said, /this is a large change \(60 lines\)/);

  // A new file of the same size still asks.
  const fresh = project({ 'src/a.js': 'module.exports = 1;\n', '.potato/config.json': cfg() });
  start(fresh);
  write(fresh.dir, { 'lib/big.js': BIG });
  assert.match(stop(fresh).json.reason, /this is a large change \(\d{3} lines\)/);

  // potato size counts a git mv the same way.
  const { p } = moved('git', ONE);
  assert.match(cli(p, ['size']).out, /\+1 source lines, \+0 test lines, in 1 file/);

  // With potato in a subdirectory, a move within it counts the same.
  const top = project({ 'pkg/src/big.js': BIG, 'pkg/.potato/config.json': cfg() });
  const sub = { ...top, dir: path.join(top.dir, 'pkg') };
  start(sub);
  fs.mkdirSync(path.join(sub.dir, 'lib'));
  sh(sub.dir, 'git', ['mv', 'src/big.js', 'lib/big.js']);
  write(sub.dir, { 'lib/big.js': ONE });
  assert.match(stop(sub).json.systemMessage, ONE_LINE, 'subdirectory');
});

test('size: hundreds of long paths are counted, not lost to the length of a command line', () => {
  const git = require('../hooks/lib/git');
  // 200 paths of about 180 characters: 36,000 characters, more than a Windows command line holds, each path
  // short of MAX_PATH under a long temp directory too.
  const dir = `d${'x'.repeat(170)}`;
  const files = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`src/${dir}/f${String(i).padStart(3, '0')}.js`, `exports.a = ${i};\nexports.b = 1;\nexports.c = 2;\n`]));
  const p = project(files);
  const base = sh(p.dir, 'git', ['rev-parse', 'HEAD']).trim();
  const kind = () => 'src';

  // A directory moved: every file pairs with its old path and none counts as new.
  sh(p.dir, 'git', ['mv', 'src', 'lib']);
  const moves = Object.fromEntries(Object.keys(files).map((f) => [f.replace(/^src/, 'lib'), f]));
  const moved = git.moveStats(p.dir, base, moves);
  assert.equal(moved.size, 200);
  assert.equal(git.changedLineCount(p.dir, base, Object.keys(moves), moved), 0);
  assert.deepEqual(git.addedByKind(p.dir, base, Object.keys(moves), kind, moved), { src: 0, test: 0, files: 200 });

  // As many new files, staged: every line counts, so a large change still asks for a review.
  sh(p.dir, 'git', ['mv', 'lib', 'src']);
  const fresh = Object.fromEntries(Object.keys(files).map((f) => [f.replace(/\.js$/, '.new.js'), files[f]]));
  write(p.dir, fresh);
  sh(p.dir, 'git', ['add', '-A']);
  assert.equal(git.changedLineCount(p.dir, base, Object.keys(fresh)), 600);
  assert.deepEqual(git.addedByKind(p.dir, base, Object.keys(fresh), kind), { src: 600, test: 0, files: 200 });
});

test('moves: a repository whose path holds the path list separator still has every change checked, and its moves paired', () => {
  const p = project({ 'src/keep.js': 'const keep = 1;\n', 'src/old.js': OLD, '.potato/rules.json': RULES, '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  // ';' on Windows, ':' elsewhere: git splits an alternate object directory named in the environment on it.
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), `potato${path.delimiter}sep-`));
  const dir = path.join(parent, 'repo');
  fs.renameSync(p.dir, dir);
  const q = { ...p, dir };
  start(q);
  mv(q, 'src/old.js', 'lib/old.js');
  write(dir, { 'src/keep.js': 'const keep = 1;\nvar bad = 2;\n' });
  const gate = stop(q).json;
  assert.equal(gate.decision, 'block', JSON.stringify(gate));
  assert.match(gate.reason, /src\/keep\.js:2 {2}\[no-var\]/, 'the edit to a tracked file is still seen');
  assert.doesNotMatch(gate.reason, /lib\/old\.js/, 'and the moved file is still paired, so its old lines are not new');
});
