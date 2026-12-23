'use strict';
// A suppression or a skipped test goes to the person when there is one, and their yes holds for exactly that line.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, project, write, hook, cli, start, config, sh, PASS } = require('./helpers');

const LIVE = { CLAUDE_CODE_ENTRYPOINT: 'cli', POTATO_LOOP: '' };
const SRC = "const t = require('node:test');\nt.it('a', () => {});\nit('slow', () => {});\nit('other', () => {});\n";
const SKIP = { old_string: "it('slow'", new_string: "it.skip('slow'" };

function fixture(cfg) {
  const p = project({ 'tests/a.test.js': SRC, 'src/a.ts': 'export const a = f(1);\n' });
  config(p, { checks: [{ name: 'ok', kind: 'test', run: PASS }], report: { required: false }, ...cfg });
  write(p.dir, { '.potato/check.js': fs.readFileSync(path.join(ROOT, 'hooks', 'lib', 'rules.js'), 'utf8') });
  commit(p, 'setup');
  start(p);
  return p;
}
function commit(p, m) {
  sh(p.dir, 'git', ['add', '-A']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', m]);
}
let calls = 0;
const call = (p, rel, edit, extra) => ({
  tool_name: 'Edit',
  tool_input: { file_path: path.join(p.dir, rel), ...edit },
  tool_use_id: `toolu_${++calls}`,
  permission_mode: 'default',
  ...extra,
});
const pre = (p, c, env) => (hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', ...c }, { ...LIVE, ...env }).json || { hookSpecificOutput: {} }).hookSpecificOutput;
// What Claude Code does once the person has said yes: make the edit, then run PostToolUse with the same id.
function ran(p, c) {
  const f = c.tool_input.file_path;
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(c.tool_input.old_string, () => c.tool_input.new_string));
  return hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_response: {}, ...c }, LIVE);
}
const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop' }).json || {};
const ci = (p, base) => spawnSync(process.execPath, ['.potato/check.js', '--base', base], { cwd: p.dir, encoding: 'utf8' });
const debts = (p) => {
  const dir = path.join(p.dir, '.potato', 'debt');
  return fs.existsSync(dir) ? fs.readdirSync(dir).map((n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))) : [];
};

test('approve: with a person there the guard asks, and shows the lines; their yes holds at the edit, the gate and in CI', () => {
  const p = fixture();
  const base = sh(p.dir, 'git', ['rev-parse', 'HEAD']).trim();
  const c = call(p, 'tests/a.test.js', SKIP);
  const asked = pre(p, c);
  assert.equal(asked.permissionDecision, 'ask');
  assert.match(asked.permissionDecisionReason, /js-skip/);
  assert.ok(asked.permissionDecisionReason.includes("it.skip('slow', () => {});"), 'the whole line, though the edit holds only its start');
  assert.deepEqual(debts(p), [], 'nothing is approved by asking');

  assert.equal(ran(p, c).json, null, 'the edit hook does not object');
  const [d, ...more] = debts(p);
  assert.equal(more.length, 0);
  assert.match(d.what, /Approved by a person.*it\.skip\('slow'/);
  assert.equal(d.ref, 'tests/a.test.js:3');

  const green = stop(p);
  assert.notEqual(green.decision, 'block', green.reason);
  assert.match(green.systemMessage, /left switched off, as approved: tests\/a\.test\.js/);
  const checked = cli(p, ['check']);
  assert.equal(checked.code, 0, checked.err);
  commit(p, 'skip it');
  const r = ci(p, base);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /accepted.*approval[\s\S]*a\.test\.js:3/);

  // Without the entry CI fails as it always did.
  assert.equal(cli(p, ['debt', 'pay', d.id]).code, 0);
  assert.equal(ci(p, base).status, 1);
});

test('approve: a comment is shown with the line it silences, and a formatter does not undo the yes', () => {
  const p = fixture();
  const c = call(p, 'src/a.ts', { old_string: 'export const a = f(1);', new_string: '// @ts-ignore\nexport const a = f(1);' });
  assert.match(pre(p, c).permissionDecisionReason, /@ts-ignore\n +export const a = f\(1\);/);
  ran(p, c);
  write(p.dir, { 'src/a.ts': '  //  @ts-ignore\nexport const a = f(1);\n' });
  assert.notEqual(stop(p).decision, 'block');
});

test('approve: the yes covers that line only, not a second one, another file or an answer that was no', () => {
  const p = fixture();
  const c = call(p, 'tests/a.test.js', SKIP);
  pre(p, c);
  ran(p, c);
  const f = path.join(p.dir, 'tests/a.test.js');
  const now = fs.readFileSync(f, 'utf8');
  assert.equal(pre(p, call(p, 'tests/a.test.js', { old_string: "it('other'", new_string: "it.skip('other'" })).permissionDecision, 'ask', 'the next one is asked about again');
  fs.writeFileSync(f, now.replace("it('other'", "it.skip('other'")); // written around the guard
  let r = stop(p);
  assert.equal(r.decision, 'block');
  assert.match(r.reason, /it\.skip\('other'/);
  assert.ok(!r.reason.includes("it.skip('slow'"), 'the approved one is not held against the agent');
  fs.writeFileSync(f, SRC.replace("it('other'", "it.skip('other'")); // swapped for the approved one
  assert.equal(stop(p).decision, 'block');

  const q = fixture();
  pre(q, call(q, 'tests/a.test.js', SKIP)); // no PostToolUse: the person said no
  write(q.dir, { 'tests/a.test.js': SRC.replace("it('slow'", "it.skip('slow'") });
  hook(q, 'potato-sense.js', { hook_event_name: 'PostToolUse', ...call(q, 'tests/a.test.js', SKIP) }, LIVE); // some other call
  r = stop(q);
  assert.equal(r.decision, 'block');
  assert.deepEqual(debts(q), []);
});

test('approve: a debt entry the agent wrote approves nothing in its session', () => {
  const p = fixture();
  const accepts = [{ file: 'tests/a.test.js', id: 'js-skip', what: 'x', lines: ["it.skip('slow', () => {});"], n: 1 }];
  write(p.dir, {
    'tests/a.test.js': SRC.replace("it('slow'", "it.skip('slow'"),
    '.potato/debt/2026-01-01-d-abcdef.json': JSON.stringify({ id: 'd-abcdef', what: 'approved', upgrade: 'x', accepts }),
  });
  const r = stop(p);
  assert.equal(r.decision, 'block');
  assert.match(r.reason, /no-new-suppression/);
  assert.match(r.reason, /d-abcdef\.json: "accepts" says a person approved/);
});

test('approve: where no person would be asked it is refused, as before', () => {
  const p = fixture();
  const edit = (extra, env) => pre(p, call(p, 'tests/a.test.js', SKIP, extra), env).permissionDecision;
  for (const m of ['acceptEdits', 'auto']) assert.equal(edit({ permission_mode: m }), 'ask', m);
  for (const m of ['bypassPermissions', 'dontAsk', 'plan', 'something-new', undefined]) assert.equal(edit({ permission_mode: m }), 'deny', String(m));
  for (const e of ['sdk-cli', 'sdk-ts', '']) assert.equal(edit({}, { CLAUDE_CODE_ENTRYPOINT: e }), 'deny', `entry point ${e}`);
  assert.equal(edit({}, { POTATO_LOOP: 'l-1' }), 'deny', 'a loop session');
  assert.equal(edit({ tool_use_id: undefined }), 'deny', 'a yes could not be recognised');
  assert.equal(pre(p, { ...call(p, 'src/a.ts', {}), tool_name: 'Write', tool_input: { file_path: path.join(p.dir, 'src/b.ts'), content: '// @ts-ignore\n'.repeat(13) } }).permissionDecision, 'deny', 'too many to read');
  assert.equal(pre(p, { ...call(p, 'x', {}), tool_name: 'Write', tool_input: { file_path: path.join(p.dir, 'eslint.config.js'), content: '/* eslint-disable */\n' } }).permissionDecision, 'ask', 'a new config file is not protected');
  write(p.dir, { 'eslint.config.js': 'module.exports = [];\n' });
  assert.equal(pre(p, call(p, 'eslint.config.js', { old_string: 'module', new_string: '/* eslint-disable */ module' })).permissionDecision, 'deny', 'a yes here would also change check config');

  hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: '/potato strict' });
  assert.equal(edit({}), 'deny', 'strict');

  const l = fixture();
  hook(l, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: '/potato loop-fragile tidy' });
  assert.equal(pre(l, call(l, 'tests/a.test.js', SKIP)).permissionDecision, 'deny', 'a fragile loop in this session');
});
