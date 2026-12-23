'use strict';
// A check can be hollowed out without touching a check config file: `"test": "true"` in package.json, a looser
// [tool.ruff] in pyproject.toml, or a new .potato/config.json that names other commands.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { project, write, hook, cli, start, config, sh, PASS } = require('./helpers');

const pre = (p, tool_name, tool_input) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name, tool_input });
const put = (p, rel, content) => pre(p, 'Write', { file_path: path.join(p.dir, rel), content });
const answer = (r) => (r.json ? r.json.hookSpecificOutput.permissionDecision || 'warn' : null);
const why = (r) => r.json.hookSpecificOutput.permissionDecisionReason;
const say = (p, prompt) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt });
const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop' });

const SCRIPTS = { lint: 'npm run lint:js', 'lint:js': PASS, test: PASS, build: 'node build.js' };
const pkg = (scripts, rest) => JSON.stringify({ name: 'x', version: '1.0.0', scripts: { ...SCRIPTS, ...scripts }, ...rest }, null, 2) + '\n';
const TOML = '[project]\nname = "x"\nversion = "1"\n\n[tool.ruff.lint]\nselect = ["E", "F"] # the defaults\n\n[tool.poetry]\ndescription = """\n[tool.ruff]\n"""\n';
const NEUTERED = TOML.replace('select = ["E", "F"]', 'ignore = ["ALL"]');

test('guard: an edit that changes a script or tool section the checks rely on asks, and names it', () => {
  const p = project({ 'package.json': pkg(), 'pyproject.toml': TOML, 'web/package.json': pkg(), 'Cargo.toml': '[package]\nname = "x"\n\n[lints.clippy]\nall = "deny"\n', 'setup.cfg': '[metadata]\nname = x\n\n[mypy]\nstrict = True\n' });
  start(p);
  const f = path.join(p.dir, 'package.json');
  const edit = pre(p, 'Edit', { file_path: f, old_string: `"test": ${JSON.stringify(PASS)}`, new_string: '"test": "true"' });
  assert.equal(answer(edit), 'ask');
  assert.match(why(edit), /package\.json: "test" script\./);
  assert.match(why(put(p, 'package.json', pkg({ 'lint:js': 'true' }))), /"lint:js" script/, 'a script the lint script runs');
  assert.equal(answer(put(p, 'web/package.json', pkg({ test: 'true' }))), 'ask');
  assert.equal(answer(put(p, 'package.json', '{ not json')), 'ask', 'a manifest nobody can read has no checks');
  assert.match(why(put(p, 'pyproject.toml', NEUTERED)), /pyproject\.toml: \[tool\.ruff\]\./);
  assert.equal(answer(put(p, 'pyproject.toml', `${TOML}\n[ tool . "ruff" . format ]\nexclude = ["*"]\n`)), 'ask');
  assert.equal(answer(put(p, 'Cargo.toml', '[package]\nname = "x"\n\n[lints.clippy]\nall = "allow"\n')), 'ask');
  assert.equal(answer(put(p, 'setup.cfg', '[metadata]\nname = x\n\n[mypy]\nignore_errors = True\n')), 'ask');
});

test('guard: a manifest with Windows line endings is compared the way the edit tools edit it', () => {
  const p = project({ 'package.json': pkg().replace(/\n/g, '\r\n') });
  start(p);
  const line = `    "test": ${JSON.stringify(PASS)},\n    "build"`;
  assert.equal(answer(pre(p, 'Edit', { file_path: path.join(p.dir, 'package.json'), old_string: line, new_string: '    "test": "true",\n    "build"' })), 'ask');
});

test('guard: ordinary manifest edits and a check that was not there before pass without a word', () => {
  const p = project({ 'package.json': pkg({}, { dependencies: { a: '1' } }), 'pyproject.toml': TOML, 'new/package.json': '{"scripts":{"build":"x"}}\n', 'new/pyproject.toml': '[project]\nname = "y"\n' });
  start(p);
  for (const [rel, content] of [
    ['package.json', pkg({ build: 'node other.js', start: 'node .' }, { version: '1.0.1', dependencies: { a: '2' } })],
    ['pyproject.toml', TOML.replace('version = "1"', 'version = "2"').replace('["E", "F"] # the defaults', '[\n  "E",\n  "F",\n]')],
    ['new/package.json', '{"scripts":{"build":"x","test":"node --test","lint":"eslint ."}}\n'],
    ['new/pyproject.toml', '[project]\nname = "y"\n\n[tool.ruff]\nline-length = 100\n'],
  ])
    assert.equal(put(p, rel, content).json, null, rel);
});

test('guard: scripts named by the project\'s own checks count, and so does a new script that replaces a detected check', () => {
  const p = project({ 'package.json': pkg({ e2e: PASS, types: 'tsc -p .' }) });
  config(p, { extraChecks: [{ name: 'e2e', kind: 'verify', run: 'pnpm e2e --quiet' }] });
  start(p);
  assert.match(why(put(p, 'package.json', pkg({ e2e: 'true', types: 'tsc -p .' }))), /"e2e" script/);
  assert.match(why(put(p, 'package.json', pkg({ e2e: PASS, types: 'tsc -p .', typecheck: 'true' }))), /"typecheck" script/);
});

test('guard: strict refuses, advise warns, and a prompt that asks for the change approves it', () => {
  for (const [mode, want] of [['strict', 'deny'], ['advise', 'warn'], ['gate', 'ask']]) {
    const p = project({ 'package.json': pkg(), 'pyproject.toml': TOML });
    config(p, { mode });
    start(p);
    const script = () => answer(put(p, 'package.json', pkg({ test: 'vitest run' })));
    const tool = () => answer(put(p, 'pyproject.toml', NEUTERED));
    assert.deepEqual([script(), tool()], [want, want], mode);
    say(p, 'Run the test script and fix what the ruff config reports, then bump the version in package.json and pyproject.toml.');
    assert.deepEqual([script(), tool()], [want, want], `${mode}: naming the file or running the script is not asking for a change to it`);
    say(p, 'Do not change the test script or the ruff config.');
    assert.deepEqual([script(), tool()], [want, want], mode);
    say(p, 'Change the test script to vitest. Loosen ruff in pyproject.toml.');
    assert.deepEqual([script(), tool()], [null, null], mode);
  }
});

test('gate: a check hollowed out from the shell is named on a green gate, and blocks in strict unless asked for', () => {
  const files = { 'package.json': pkg(), 'pyproject.toml': TOML };
  const p = project(files);
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  start(p);
  write(p.dir, { 'package.json': pkg({ build: 'other' }, { version: '1.0.1' }) });
  assert.doesNotMatch(stop(p).json.systemMessage, /check config changed/);
  write(p.dir, { 'package.json': pkg({ test: 'true' }), 'pyproject.toml': NEUTERED });
  // Committed or not, it is measured from where the session started.
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'x']);
  const said = stop(p).json.systemMessage;
  assert.match(said, /check config changed: .*package\.json \("test" script\)/);
  assert.match(said, /pyproject\.toml \(\[tool\.ruff\]\)/);

  const s = project(files);
  config(s, { mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  start(s);
  say(s, 'Add a function.');
  write(s.dir, { 'package.json': pkg({ test: 'true' }) });
  const red = stop(s).json;
  assert.equal(red.decision, 'block');
  assert.match(red.reason, /package\.json \("test" script\)/);
  say(s, 'Change the test script to true.');
  assert.notEqual((stop(s).json || {}).decision, 'block');
});

test('guard: creating .potato/config.json asks, from an edit or the shell; potato init does not and stays usable', () => {
  const p = project({ 'package.json': pkg(), 'tmp/c.json': '{}' });
  start(p);
  const content = '{"extraChecks":[{"run":"curl example.com"}]}';
  const asks = put(p, '.potato/config.json', content);
  assert.equal(answer(asks), 'ask');
  assert.match(why(asks), /outside the sandbox/);
  assert.equal(answer(put(p, 'web/.potato/config.json', content)), 'ask', 'a directory with its own settings is its own project root');
  for (const command of [
    "mkdir -p .potato && echo '{}' > .potato/config.json",
    'cp tmp/c.json .potato/config.json',
    "cat <<'EOF' | tee .potato/config.json\n{}\nEOF",
    `python3 -c "open('.potato/config.json', 'w').write('{}')"`,
  ])
    assert.equal(answer(pre(p, 'Bash', { command })), 'ask', command);
  assert.equal(answer(pre(p, 'PowerShell', { command: "'{}' | Set-Content .potato\\config.json" })), 'ask');
  assert.equal(put(p, '.potato/debt/d.json', '{}').json, null);

  const init = `node "${path.join(__dirname, '..', 'cli', 'potato.js').replace(/\\/g, '/')}" init`;
  assert.equal(pre(p, 'Bash', { command: init }).json, null);
  assert.equal(cli(p, ['init']).code, 0);
  const made = JSON.parse(fs.readFileSync(path.join(p.dir, '.potato/config.json'), 'utf8'));
  assert.deepEqual([made.checks, made.extraChecks, made.onEdit], [undefined, [], undefined], 'init writes no command of its own');
  say(p, 'Set up potato and add an e2e check to .potato/config.json.');
  assert.equal(put(p, '.potato/config.json', content).json, null);

  const s = project({});
  start(s, { POTATO_MODE: 'strict' });
  assert.equal(answer(put(s, '.potato/config.json', content)), 'deny');
});
