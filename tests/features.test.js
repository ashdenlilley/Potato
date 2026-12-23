'use strict';
// Features adapted from ponytail (reuse ladder, status line, debt, map) and caveman (shrink, report, prose lint, terse subagents).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const deps = require('../hooks/lib/deps');
const { ROOT, project, write, hook, cli, start, config, sh, PASS, FAIL } = require('./helpers');

const pre = (p, tool_name, tool_input) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name, tool_input });
const post = (p, tool_name, tool_input, extra) => hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name, tool_input, ...(extra || {}) });
const stop = (p, last) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop', ...(last === undefined ? {} : { last_assistant_message: last }) });
const say = (p, prompt) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt });
const decision = (r) => r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.permissionDecision;
const ctx = (r) => (r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.additionalContext) || '';
const REPORT = 'Done.\n\n**Changed:** added x.js\n**Verified:** `npm test` -> 3 passed\n**Not verified:** nothing\n**Needs you:** nothing';

test('deps: new names are found in every manifest format, version bumps are not', () => {
  assert.deepEqual(deps.added('web/package.json', '{"dependencies":{"a":"1"}}', '{"dependencies":{"a":"2","left-pad":"1"},"devDependencies":{"x":"1"}}'), ['left-pad', 'x']);
  assert.deepEqual(deps.added('package.json', '{"dependencies":{"a":"1"}}', '{"dependencies":{"a":"2"},"scripts":{"t":"x"}}'), []);
  assert.deepEqual(
    deps.added('pyproject.toml', '[project]\ndependencies = ["requests>=2"]\n', '[project]\ndependencies = [\n  "requests>=2",\n  "httpx[http2]>=0.27",\n]\n[tool.poetry.dependencies]\npython = "^3.11"\nrich = "^13"\n'),
    ['httpx', 'rich']
  );
  assert.deepEqual(deps.added('Cargo.toml', '[dependencies]\nserde = "1"\n', '[package]\nname = "x"\n[dependencies]\nserde = "1"\ntokio = { version = "1" }\n[dev-dependencies.insta]\nversion = "1"\n'), ['tokio', 'insta']);
  assert.deepEqual(deps.added('go.mod', 'module x\nrequire a.b/c v1.0.0\n', 'module x\nrequire (\n\ta.b/c v1.2.0\n\tgithub.com/x/y v0.2.0 // indirect\n)\n'), ['github.com/x/y']);
  assert.deepEqual(deps.added('requirements-dev.txt', 'flask==2\n', 'flask==3\n# note\nPy_Yaml>=6\n-r base.txt\n'), ['py-yaml']);
});

test('deps: install commands that add packages are recognised; plain installs are not', () => {
  assert.deepEqual(deps.installsIn('npm i lodash -D'), ['lodash']);
  assert.deepEqual(deps.installsIn('cd web && pnpm add -D vitest @types/node'), ['vitest', '@types/node']);
  assert.deepEqual(deps.installsIn('cargo add serde --features derive'), ['serde']);
  for (const c of ['npm install', 'npm ci', 'pip install -r requirements.txt', 'pip install -e .', 'python -m pip install --upgrade pip', 'npm run build', 'go get ./...'])
    assert.deepEqual(deps.installsIn(c), [], c);
});

test('guard: adding a dependency asks in gate mode, is refused in strict, and can be switched off', () => {
  const p = project({ 'package.json': '{\n  "dependencies": {\n    "a": "1.0.0"\n  }\n}\n' });
  start(p);
  const f = path.join(p.dir, 'package.json');
  const add = { file_path: f, old_string: '"a": "1.0.0"', new_string: '"a": "1.0.0",\n    "left-pad": "1.3.0"' };
  const asked = pre(p, 'Edit', add);
  assert.equal(decision(asked), 'ask');
  assert.match(asked.json.hookSpecificOutput.permissionDecisionReason, /left-pad.*already in this codebase/s);
  assert.equal(pre(p, 'Edit', { file_path: f, old_string: '1.0.0', new_string: '1.1.0' }).json, null, 'a version bump is not a new dependency');
  assert.equal(decision(pre(p, 'Bash', { command: 'npm install zod' })), 'ask');
  assert.equal(pre(p, 'Bash', { command: 'npm install' }).json, null);
  say(p, '/potato strict');
  assert.equal(decision(pre(p, 'Edit', add)), 'deny');
  const off = project({ 'package.json': '{"dependencies":{}}' });
  config(off, { guard: { dependencies: 'allow' } });
  start(off);
  assert.equal(pre(off, 'Bash', { command: 'npm install zod' }).json, null);
});

test('gate: a dependency added around the guard is surfaced to the human', () => {
  const p = project({ 'package.json': '{"dependencies":{"a":"1"}}\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);
  write(p.dir, { 'package.json': '{"dependencies":{"a":"1","sneaky":"9"}}\n' });
  assert.match(stop(p).json.systemMessage, /new dependencies: sneaky \(package\.json\)/);
});

test('deps: a package.json with a byte-order mark, which npm reads, is read the same; the mark gained or lost is no dependency', () => {
  const BOM = String.fromCharCode(0xfeff);
  const pkg = '{\n  "dependencies": {\n    "a": "1.0.0"\n  }\n}\n';
  const add = (f) => ({ file_path: f, old_string: '"a": "1.0.0"', new_string: '"a": "1.0.0",\n    "left-pad": "1.3.0"' });

  // The guard, on an Edit to a manifest that has the mark, and on one that gains it in the same write.
  const p = project({ 'package.json': BOM + pkg });
  start(p);
  const f = path.join(p.dir, 'package.json');
  assert.equal(decision(pre(p, 'Edit', add(f))), 'ask');
  const plain = project({ 'package.json': pkg });
  start(plain);
  const g = path.join(plain.dir, 'package.json');
  assert.equal(decision(pre(plain, 'Write', { file_path: g, content: BOM + pkg.replace('"1.0.0"', '"1.0.0",\n    "left-pad": "1.3.0"') })), 'ask', 'mark added with it');
  assert.equal(pre(plain, 'Write', { file_path: g, content: BOM + pkg }).json, null, 'the mark alone adds nothing');
  say(p, '/potato strict');
  assert.equal(decision(pre(p, 'Edit', add(f))), 'deny');

  // The Stop gate, for a dependency added around the guard.
  const around = project({ 'package.json': `${BOM}{"dependencies":{"a":"1"}}\n` });
  config(around, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(around.dir, 'git', ['add', '-A']);
  start(around);
  write(around.dir, { 'package.json': `${BOM}{"dependencies":{"a":"1","sneaky":"9"}}\n` });
  assert.match(stop(around).json.systemMessage, /new dependencies: sneaky \(package\.json\)/);

  // npm drops the mark when it rewrites the file: in strict mode that is no new dependency and no block.
  const npm = project({ 'package.json': `${BOM}{"dependencies":{"a":"1","b":"2"}}\n` });
  config(npm, { mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(npm.dir, 'git', ['add', '-A']);
  sh(npm.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'config']);
  start(npm);
  write(npm.dir, { 'package.json': '{"dependencies":{"a":"1","b":"3"}}\n' });
  const r = stop(npm);
  assert.notEqual(r.json && r.json.decision, 'block', r.json && r.json.reason);
  assert.doesNotMatch(JSON.stringify(r.json), /new dependencies/);
});

test('shrink: long successful output is folded with the full text kept on disk; short output is untouched', () => {
  const p = project();
  start(p);
  const scratch = fs.mkdtempSync(path.join(p.state, 'scratch-'));
  const big = Array.from({ length: 2000 }, (_, i) => `line ${i} of a very chatty build`).join('\n');
  const run = (stdout, extra) =>
    hook(p, 'potato-shrink.js', {
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_use_id: 'toolu_1',
      scratchpad_dir: scratch,
      tool_input: { command: 'make build' },
      tool_response: { stdout, stderr: '', interrupted: false, isImage: false, noOutputExpected: false, ...(extra || {}) },
    });
  const r = run(big);
  const out = r.json.hookSpecificOutput.updatedToolOutput;
  assert.ok(out.stdout.length < 9000, `folded to ${out.stdout.length}`);
  assert.ok(out.stdout.startsWith('line 0 of'));
  assert.ok(out.stdout.endsWith('line 1999 of a very chatty build'));
  assert.equal(out.interrupted, false, 'the rest of the tool output shape is preserved');
  const file = out.stdout.match(/Full output: (\S+)/)[1];
  assert.ok(file.startsWith(scratch));
  assert.ok(fs.readFileSync(file, 'utf8').includes('line 1000 of a very chatty build'));
  assert.equal(run('ok\n').json, null);
  assert.equal(run(big, { isImage: true }).json, null);
  config(p, { shrink: { enabled: false } });
  assert.equal(run(big).json, null);
});

test('report: after a change the final message must carry the four labelled lines; conversation turns are left alone', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);
  assert.equal(stop(p, 'It works by reading stdin.').json, null, 'nothing changed: no report needed');

  write(p.dir, { 'x.js': '1\n' });
  const asked = stop(p, 'All done, tests pass!');
  assert.equal(asked.json.decision, 'block');
  assert.match(asked.json.reason, /missing: Changed, Verified, Not verified, Needs you/);
  const partial = stop(p, 'Changed: x.js\nVerified: npm test -> ok');
  assert.match(partial.json.reason, /missing: Not verified, Needs you/);
  const third = stop(p, 'still no report');
  assert.equal(third.json.decision, undefined, 'asks twice, then tells the human instead of looping');
  assert.match(third.json.systemMessage, /no end-of-task report/);

  say(p, 'next task');
  write(p.dir, { 'y.js': '1\n' });
  const ok = stop(p, REPORT);
  assert.equal(ok.json.decision, undefined);
  assert.match(ok.json.systemMessage, /✓ unit/);
});

test('rule add warns when a rule exempts files, since old lines never fail a rule anyway', () => {
  const p = project({ 'src/legacy.js': 'throw new Error("x");\n' });
  const r = cli(p, ['rule', 'add', '--id', 'no-plain-error', '--pattern', 'new Error\\(', '--paths', 'src/**', '--except', 'src/legacy.js', '--message', 'Throw AppError with a code so callers can branch on it.', '--bad', 'throw new Error("x")']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /legacy files need no exception/);
  assert.match(ctx(start(p)), /left to the gate/);
});

test('report: not required in advise mode or when switched off', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }], report: { required: false } });
  sh(p.dir, 'git', ['add', '-A']);
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  assert.equal(stop(p, 'done').json.decision, undefined);
});

test('prose lint: a dead reference in an instruction file comes back on edit and fails `potato prose`', () => {
  const p = project({ 'src/real.ts': '', 'CLAUDE.md': '# Map\n\nHandlers live in `src/real.ts`.\n' });
  start(p);
  assert.equal(cli(p, ['prose']).code, 0);
  write(p.dir, { 'CLAUDE.md': '# Map\n\nHandlers live in `src/real.ts`.\nNever call the client from `src/gone/api.ts` directly.\nNever call the client from `src/gone/api.ts` directly.\n' });
  const r = post(p, 'Edit', { file_path: path.join(p.dir, 'CLAUDE.md'), old_string: 'a', new_string: 'ab' });
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /CLAUDE\.md:4 {2}\[dead-ref\] `src\/gone\/api\.ts` does not exist/);
  assert.match(r.json.reason, /\[duplicate\]/);
  const lint = cli(p, ['prose']);
  assert.equal(lint.code, 1);
  assert.match(lint.out, /Could be checks instead of prose/);
  assert.match(lint.err, /dead-ref/);
});

test('debt: a shortcut needs a what and an upgrade condition; pay removes it', () => {
  const p = project({ 'src/a.js': '' });
  assert.match(cli(p, ['debt', 'add', '--what', 'Retry loop has no backoff yet']).err, /--upgrade/);
  assert.match(cli(p, ['debt', 'add', '--what', 'Retry loop has no backoff yet', '--upgrade', 'before prod', '--ref', 'src/nope.js']).err, /not a file in this project/);
  const add = cli(p, ['debt', 'add', '--what', 'Retry loop has no backoff yet', '--upgrade', 'before this handles production traffic', '--ref', 'src/a.js:1']);
  assert.equal(add.code, 0, add.err);
  const id = add.out.match(/d-[0-9a-f]{6}/)[0];
  assert.match(cli(p, ['debt', 'list']).out, /Retry loop has no backoff yet {2}\(src\/a\.js:1\)\n {4}fix: before this handles/);
  start(p);
  assert.match(ctx(start(p)), /Debt: 1 open shortcut/);
  assert.match(cli(p, ['summary']).out, /## Debt on record/);
  assert.match(cli(p, ['debt', 'pay', id]).out, /Paid/);
  assert.match(cli(p, ['debt', 'list']).out, /No debt on record/);
});

test('map: session start carries a compact map of where code lives, and it can be turned off', () => {
  const files = { 'src/api/a.ts': '', 'src/api/b.ts': '', 'src/ui/c.tsx': '', 'tests/a.test.ts': '', 'node_modules/x/i.js': '' };
  const p = project(files);
  const text = ctx(start(p));
  assert.match(text, /Map \(\d+ files; extend what is here/);
  assert.match(text, /src\/api\/ {2}2 \(\.ts 2\)/);
  assert.doesNotMatch(text, /node_modules/);
  const off = project(files);
  config(off, { map: { enabled: false } });
  assert.doesNotMatch(ctx(start(off)), /Map \(/);
});

test('status line: shows mode and the last gate result, through the stable launcher', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  sh(p.dir, 'git', ['add', '-A']);
  const cfgDir = fs.mkdtempSync(path.join(p.state, 'cfg-'));
  start(p, { CLAUDE_CONFIG_DIR: cfgDir });
  const launcher = path.join(cfgDir, 'potato', 'statusline.js');
  assert.ok(fs.existsSync(launcher));
  const line = () =>
    spawnSync(process.execPath, [launcher], {
      input: JSON.stringify({ session_id: p.sid, workspace: { project_dir: p.dir, current_dir: p.dir } }),
      encoding: 'utf8',
      env: { ...process.env, POTATO_STATE_DIR: p.state, CLAUDE_PROJECT_DIR: '' },
    }).stdout;
  assert.match(line(), /potato gate · .*gate idle/);
  write(p.dir, { 'x.js': '1\n' });
  stop(p);
  assert.match(line(), /✗ red.* 1\/5/);
});

test('size: the gate tells the human how much was written, and `potato size` gives the same to the agent', () => {
  const p = project({ 'src/a.js': 'export const a = 1;\n', 'package.json': '{"dependencies":{"x":"1"}}\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'cfg']);
  start(p);
  write(p.dir, {
    'src/a.js': 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n',
    'src/new.js': 'export const d = 4;\n\nexport const e = 5;\n',
    'tests/a.test.js': 'test("a", () => {});\n',
    'README.md': 'docs do not count\n',
    'package.json': '{"dependencies":{"x":"1","left-pad":"1"}}\n',
  });
  const green = stop(p, REPORT);
  assert.match(green.json.systemMessage, /✓ unit \([\d.]+s\) · \+5 source, \+1 test lines in 4 files/);
  const size = cli(p, ['size']);
  assert.match(size.out, /\+5 source lines, \+1 test lines, in 4 file\(s\) \(uncommitted\)/);
  assert.match(size.out, /New files: .*src\/new\.js/);
  assert.match(size.out, /New dependencies: left-pad/);
});

test('the trimmer keeps its own report format, like the reviewer', () => {
  const p = project();
  start(p);
  assert.equal(hook(p, 'potato-subagent.js', { hook_event_name: 'SubagentStart', agent_type: 'potato:trimmer' }).json, null);
  const text = ctx(start(p));
  assert.match(text, /Smallest complete change/);
  assert.match(text, /Complete still means validated input, handled errors and one focused test/);
});

test('this repository keeps its own rule: the vendored runner uses only Node built-ins', () => {
  const src = fs.readFileSync(path.join(ROOT, 'hooks/lib/rules.js'), 'utf8');
  const required = [...src.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  assert.deepEqual(required.sort(), ['child_process', 'fs', 'path', 'vm']);
});
