'use strict';
// Each test pins a defect found by independent review of the first version.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const detect = require('../hooks/lib/detect');
const rt = require('../hooks/lib/runtime');
const summary = require('../hooks/lib/summary');
const { ROOT, project, write, hook, cli, start, config, sh, PASS, FAIL, BEATS, assertBeatsStop } = require('./helpers');

const pre = (p, tool_name, tool_input) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name, tool_input });
const stop = (p) => hook(p, 'potato-gate.js', { hook_event_name: 'Stop' });
const say = (p, prompt) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt });
const decision = (r) => r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.permissionDecision;
const commit = (p, msg, extra) => sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', msg, ...(extra || [])]);
const RULE = ['--message', 'Await the event instead of guessing with a timer.'];

test('a brace glob in --paths is one glob, and the gate survives a malformed one in config', () => {
  const p = project({ 'src/a.ts': 'ok\n' });
  const add = cli(p, ['rule', 'add', '--id', 'no-timer', '--pattern', 'setTimeout\\(', '--paths', 'src/**/*.{ts,tsx},lib/**', '--bad', 'setTimeout(f, 0)', ...RULE]);
  assert.equal(add.code, 0, add.err);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(p.dir, '.potato/rules.json'), 'utf8')).rules[0].paths, ['src/**/*.{ts,tsx}', 'lib/**']);
  assert.match(cli(p, ['rule', 'add', '--id', 'x', '--pattern', 'y', '--paths', 'src/*.{ts', ...RULE]).err, /unbalanced braces/);
  config(p, { guard: { exclude: ['src/{broken'] }, checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  start(p);
  write(p.dir, { 'src/a.ts': 'setTimeout(x, 1);\n' });
  assert.equal(stop(p).json.decision, 'block', 'a bad glob must not switch the gate off');
});

test('a configured check with no name still blocks when it fails', () => {
  const p = project();
  config(p, { checks: [{ kind: 'test', run: FAIL }] });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  assert.equal(stop(p).json.decision, 'block');
});

test('a hook that crashes tells the human instead of failing silently', () => {
  const p = project();
  fs.mkdirSync(path.join(p.dir, '.potato'), { recursive: true });
  fs.mkdirSync(path.join(p.dir, '.potato', 'config.json'));
  const r = hook(p, 'potato-gate.js', { hook_event_name: 'Stop' });
  assert.equal(r.code, 0);
  if (r.json) assert.match(r.json.systemMessage || '', /crashed|potato/);
});

test('before the first commit, editing a staged file still triggers the gate', () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'potato-nohead-')));
  const p = { dir, state: fs.mkdtempSync(path.join(os.tmpdir(), 'potato-state-')), sid: 's1' };
  write(dir, { 'a.js': '1\n' });
  sh(dir, 'git', ['init', '-q']);
  sh(dir, 'git', ['add', '-A']);
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  sh(dir, 'git', ['add', '-A']);
  start(p);
  assert.equal(stop(p).json, null);
  write(dir, { 'a.js': '1234567\n' });
  assert.equal(stop(p).json.decision, 'block');
});

test('after a release, a new correction on the same tree is still enforced', () => {
  const p = project();
  config(p, { ratchet: { block: true }, checks: [{ name: 'unit', kind: 'test', run: FAIL }], gate: { maxAttempts: 1 } });
  start(p);
  write(p.dir, { 'x.js': '1\n' });
  stop(p);
  assert.match(stop(p).json.systemMessage, /still RED/);
  assert.equal(stop(p).json, null);
  say(p, 'ok');
  say(p, "no, don't use var anywhere in this codebase");
  const r = stop(p);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /open corrections/);
});

test('the CI runner fails loudly when the base cannot be resolved', () => {
  const p = project();
  cli(p, ['init']);
  const r = spawnSync(process.execPath, ['.potato/check.js', '--base', 'origin/does-not-exist'], { cwd: p.dir, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot find a merge base/);
});

test('gate: touching or moving a line that already carried a marker is not a new suppression', () => {
  const p = project({ 'src/a.js': 'run(); // eslint-disable-line no-console\n', 'tests/old.test.ts': '// @ts-ignore\nit("x", () => {});\n' });
  config(p, { mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  commit(p, 'cfg', ['--allow-empty']);
  sh(p.dir, 'git', ['add', '-A']);
  commit(p, 'cfg2', ['--allow-empty']);
  start(p);
  write(p.dir, { 'src/a.js': 'runAll(); // eslint-disable-line no-console\n' });
  sh(p.dir, 'git', ['mv', 'tests/old.test.ts', 'tests/renamed.test.ts']);
  const r = stop(p);
  assert.equal(r.json.decision, undefined, JSON.stringify(r.json));
});

test("gate: a teammate's commits that arrive mid-session are not held against the agent", () => {
  const p = project({ 'tsconfig.json': '{"strict":true}\n', 'src/a.ts': 'export const a = 1;\n' });
  config(p, { mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  commit(p, 'cfg');
  start(p);
  write(p.dir, { 'tsconfig.json': '{"strict":false}\n', 'src/a.ts': '// @ts-ignore\nexport const a = 1;\n' });
  spawnSync('git', ['-c', 'user.name=mate', '-c', 'user.email=m@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'theirs'], {
    cwd: p.dir,
    env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z', GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z' },
  });
  write(p.dir, { 'src/mine.ts': 'export const b = 2;\n' });
  const r = stop(p);
  assert.equal(r.json.decision, undefined, JSON.stringify(r.json));
});

test('strict: adding a potato rule to a committed rules file is tightening, not weakening', () => {
  const p = project({ '.potato/rules.json': JSON.stringify({ rules: [{ id: 'a', pattern: 'aaa', message: 'no aaa in this codebase please' }] }) });
  config(p, { mode: 'strict', checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  sh(p.dir, 'git', ['add', '-A']);
  commit(p, 'cfg');
  start(p);
  assert.equal(cli(p, ['rule', 'add', '--id', 'no-timer', '--pattern', 'setTimeout\\(', '--bad', 'setTimeout(f, 0)', ...RULE]).code, 0);
  assert.equal(stop(p).json.decision, undefined);
  write(p.dir, { '.potato/rules.json': JSON.stringify({ rules: [] }) });
  assert.equal(stop(p).json.decision, 'block', 'removing a rule is weakening');
});

test('with no SessionStart, the first prompt does not make the gate run on an untouched tree', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: FAIL }] });
  sh(p.dir, 'git', ['add', '-A']);
  say(p, 'what does this repo do?');
  assert.equal(stop(p).json, null);
});

test("the review prompt counts the session's lines, not the user's earlier uncommitted work", () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }], review: { suggestAtLines: 50 } });
  sh(p.dir, 'git', ['add', '-A']);
  write(p.dir, { 'draft.js': Array.from({ length: 900 }, (_, i) => `// ${i}`).join('\n') });
  start(p);
  write(p.dir, { 'small.js': 'export const x = 1;\n' });
  const r = stop(p);
  assert.equal(r.json.decision, undefined, JSON.stringify(r.json));
});

test('guard: look-alikes in other languages, and existing markers in notebooks, are left alone', () => {
  const p = project({
    'nb.ipynb': JSON.stringify({ cells: [{ id: 'c1', cell_type: 'code', source: ['import os  # noqa: F401\n', 'x = 1\n'] }] }),
  });
  start(p);
  assert.equal(pre(p, 'Write', { file_path: path.join(p.dir, 'train.py'), content: 'model.fit(X, y)\n' }).json, null);
  assert.equal(pre(p, 'Write', { file_path: path.join(p.dir, 'iter.rs'), content: 'let v = it.skip(1);\n' }).json, null);
  assert.equal(pre(p, 'NotebookEdit', { notebook_path: path.join(p.dir, 'nb.ipynb'), cell_id: 'c1', new_source: 'import os  # noqa: F401\nx = 2\n' }).json, null);
  assert.equal(decision(pre(p, 'NotebookEdit', { notebook_path: path.join(p.dir, 'nb.ipynb'), cell_id: 'c1', new_source: 'import os  # noqa: F401\nimport re  # noqa\n' })), 'deny');
  assert.equal(
    decision(pre(p, 'Edit', { file_path: path.join(p.dir, 'a.js'), old_string: '// eslint-disable-next-line no-console', new_string: '/* eslint-disable */' })),
    'deny',
    'widening a line suppression to the whole file'
  );
});

test('guard: shell commands are parsed by segment, and quoted or searched-for text is not a flag', () => {
  const p = project({ 'tests/a.test.js': '', 'out.log': '' });
  start(p);
  const bash = (command) => decision(pre(p, 'Bash', { command }));
  for (const ok of [
    'rm -f out.log\nnpx jest tests/a.test.js',
    'grep -rn HUSKY=0 .github',
    'grep -c core.hooksPath= README.md',
    'git log --grep=commit -n 5',
    'git merge --no-verify-signatures main',
    "git commit -F - <<'EOF'\nexplain why --no-verify is banned\nEOF",
    'git config core.hooksPath .husky',
  ])
    assert.ok(!bash(ok), ok);
  for (const bad of ['git commit --no-veri -m x', 'git commit -nF msg.txt', 'export HUSKY=0 && git push', 'git config core.hooksPath /dev/null'])
    assert.equal(bash(bad), 'deny', bad);
  for (const del of ['echo x\nrm tests/a.test.js', 'rm tests/*.test.js', 'cd tests && rm a.test.js']) assert.equal(bash(del), 'ask', del);
});

test('guard: text that names a deletion is not one, and a deletion hidden in quotes still is', () => {
  const p = project({ 'tests/a.test.js': '' });
  config(p, { mode: 'strict' });
  start(p);
  const run = (command, tool) => decision(pre(p, tool || 'Bash', { command }));
  const said = [
    `node "${path.join(ROOT, 'cli', 'potato.js').replace(/\\/g, '/')}" debt add --what "kept for now; rm tests/a.test.js" --upgrade "v2"`,
    "node 'C:\\plugins\\cli\\potato.js' ledger add --layer prose --lesson 'never; rm tests/a.test.js'",
    'cd src && git add -A && git commit -m "Refuse x; rm tests/a.test.js" && git push -u origin main',
    "git commit -m 'Refuse `rm tests/a.test.js`; rm tests/a.test.js too'",
    'grep -rn "x; rm tests/a.test.js" docs 2>/dev/null | head -5',
    'gh pr create --title "Guard" --body "x\nrm tests/a.test.js\n"',
  ];
  for (const ok of said) {
    assert.ok(!run(ok), ok);
    assert.ok(!run(ok, 'PowerShell'), `PowerShell: ${ok}`);
  }
  const rm = 'rm tests/a.test.js';
  for (const bad of [
    'rm "tests/a.test.js"',
    "rm 'tests/a.test.js'",
    `bash -c "${rm}"`,
    `bash -c 'true; ${rm}'`,
    `sudo /bin/sh -e -c '${rm}'`,
    'cd tests && bash -lc "rm a.test.js"',
    'bash -c "rm \\"tests/a.test.js\\""',
    `eval "${rm}"`,
    `eval "true; ${rm}"`,
    `echo "$(${rm})"`,
    `echo "\`${rm}\`"`,
    `echo "$(true; ${rm})"`,
    `git commit -m "x $(${rm})"`,
    `rm $(echo x) tests/a.test.js`,
    `echo "true; ${rm}; true" | bash`,
    `bash <<< "true; ${rm}; true"`,
    `echo "x; ${rm}; x" > s.sh`,
    `echo "x; ${rm}; x"; eval "$_"`,
    `X="true; ${rm}"; $X`,
    `GIT_EDITOR="true; ${rm}; true" git commit`,
    `git push --receive-pack="true; ${rm}; true" . HEAD`,
    `printf -v x "true; ${rm}; true"`,
    `echo \\"; ${rm}; echo \\"`,
    `echo x # it's\n${rm} # it's`,
    `echo ok && ${rm}`,
    'rm \\\n  tests/a.test.js',
  ])
    assert.equal(run(bad), 'deny', bad);
  for (const bad of [
    'Remove-Item "tests\\a.test.js"',
    "Remove-Item 'tests/a.test.js'",
    'Remove-Item `\n  tests/a.test.js',
    'powershell -NoProfile -Command "Remove-Item tests\\a.test.js"',
    "pwsh -c 'true; ri tests/a.test.js'",
    'cmd /c "del tests\\a.test.js"',
    'iex "Remove-Item tests/a.test.js"',
    'Invoke-Expression "$x; Remove-Item tests/a.test.js"',
    'echo "$(Remove-Item tests/a.test.js)"',
    'echo "x; Remove-Item tests/a.test.js; x" | iex',
    'echo "C:\\"; Remove-Item tests/a.test.js; echo "C:\\"',
  ])
    assert.equal(run(bad, 'PowerShell'), 'deny', bad);
});

test('config: an on/off setting that is not true or false keeps its default, and the human is told which', () => {
  const p = project({ 'src/a.js': '1\n' });
  const bad = { gate: { skipNonCode: 'false', reuse: 0 }, report: { required: 'no' }, shrink: { enabled: 'false' }, map: { enabled: 'false' }, tdd: { enabled: 'false', confirm: 'true' } };
  write(p.dir, { '.potato/config.json': JSON.stringify({ ...bad, checks: [{ name: 'unit', kind: 'test', run: PASS }] }) });
  start(p);
  write(p.dir, { 'src/a.js': '2\n' });
  const told = stop(p).json.systemMessage;
  for (const [section, fields] of Object.entries(bad))
    for (const f of Object.keys(fields)) {
      assert.match(told, new RegExp(`"${section}\\.${f}" is not true or false`));
      assert.equal(rt.loadConfig(p.dir)[section][f], rt.DEFAULTS[section][f]);
    }
  // Real booleans, and settings that are not on/off, are left as written.
  write(p.dir, { '.potato/config.json': JSON.stringify({ gate: { reuse: false, maxAttempts: 2 }, map: { enabled: false }, extraChecks: { name: 'x', run: PASS }, guard: { exclude: 'gen/**' } }) });
  const cfg = rt.loadConfig(p.dir);
  assert.equal(cfg.error, null);
  assert.deepEqual([cfg.gate.reuse, cfg.gate.maxAttempts, cfg.map.enabled, cfg.extraChecks.length, cfg.guard.exclude], [false, 2, false, 1, ['gen/**']]);
});

test('activity older than 90 days is dropped when a session starts, and the rest is kept as it was', () => {
  const p = project();
  const file = path.join(p.state, 'events.jsonl');
  const line = (days, id) => JSON.stringify({ t: new Date(Date.now() - days * 86400000).toISOString(), type: 'correction', id });
  fs.writeFileSync(file, [line(200, 'a'), line(91, 'b'), '{"t":"20', line(89, 'c'), line(0, 'd')].join('\n') + '\n');
  start(p);
  const left = fs.readFileSync(file, 'utf8');
  assert.deepEqual(left.trim().split('\n').map((l) => JSON.parse(l).id), ['c', 'd']);
  start(p);
  assert.equal(fs.readFileSync(file, 'utf8'), left);
});

test('CLI: ids, refs and flag values cannot reach outside what they name', () => {
  const p = project({ 'tsconfig.json': '{}\n' });
  cli(p, ['rule', 'add', '--id', 'keep', '--pattern', 'zzz', '--bad', 'zzz', ...RULE]);
  cli(p, ['ledger', 'dismiss', `../../${path.basename(p.dir)}/.potato/rules`]);
  cli(p, ['debt', 'pay', '../rules']);
  assert.ok(fs.existsSync(path.join(p.dir, '.potato/rules.json')), 'dismiss must not delete arbitrary files');
  const outside = cli(p, ['ledger', 'add', '--layer', 'static', '--lesson', 'x', '--ref', '../../etc/passwd']);
  assert.match(outside.err, /not a file in this project/);
  assert.match(cli(p, ['ledger', 'add', '--layer', 'static', '--lesson', 'x', '--ref', '.']).err, /not a file in this project/);
  assert.match(cli(p, ['rule', 'add', '--id', 'b', '--pattern', 'git push', '--bad', '--force', ...RULE]).err, /would miss/, 'a value that looks like a flag is still a value');
  assert.match(cli(p, ['rule', 'add', '--id', 'c', '--pattern', 'x*', ...RULE]).err, /empty string/);
  fs.writeFileSync(path.join(p.dir, '.potato/rules.json'), '<<<<<<< HEAD\n{"rules":[]}\n');
  assert.match(cli(p, ['rule', 'add', '--id', 'd', '--pattern', 'ddd', ...RULE]).err, /does not parse/);
  assert.match(fs.readFileSync(path.join(p.dir, '.potato/rules.json'), 'utf8'), /<<<<<<< HEAD/, 'not overwritten');
});

test('Notion page ids come from the end of the URL path', () => {
  const id = '0123456789abcdef0123456789abcdef';
  assert.equal(summary.pageId(`https://www.notion.so/acme/Plain-Title-${id}?pvs=4`), id);
  assert.equal(summary.pageId(`https://www.notion.so/Decade-2020-${id}`), id);
  assert.equal(summary.pageId('01234567-89ab-cdef-0123-456789abcdef'), id);
  assert.equal(summary.pageId('https://www.notion.so/acme/Untitled'), null);
});

test('detection: an unadopted ruff on PATH is not gated on, and a bare root package.json does not hide packages below', () => {
  const plan = (p) => detect.resolve(p.dir, rt.loadConfig(p.dir));
  const py = project({ 'requirements.txt': 'flask==3\n' });
  assert.ok(!plan(py).checks.some((c) => /ruff/.test(c.run)));
  const mono = project({ 'package.json': '{"private":true,"workspaces":["frontend"]}', 'frontend/package.json': JSON.stringify({ scripts: { test: 'vitest run' } }) });
  assert.ok(plan(mono).checks.some((c) => c.cwd === 'frontend' && c.kind === 'test'));
});

test('a timed-out check does not leave its children running', () => {
  const checks = require('../hooks/lib/checks');
  const p = project(BEATS);
  const r = checks.runCheck(p.dir, { name: 'slow', kind: 'test', run: 'node slow.js', timeout: 8 }, {});
  assert.equal(r.timedOut, true);
  assert.equal(r.ok, false);
  assert.match(r.output, /timed out after 8s/);
  assertBeatsStop(p);
});

test('the runner that keeps time for a check on Windows ends the whole tree, and passes output and exit code through', () => {
  const tree = path.join(__dirname, '..', 'hooks', 'lib', 'tree.js');
  const p = project(BEATS);
  // The limit is for a tree that was not ended: its last process holds the output open until it stops by itself.
  const run = (ms, command) => spawnSync(process.execPath, [tree, String(ms), command], { cwd: p.dir, encoding: 'utf8', timeout: 60000 });
  assert.equal(run(8000, 'node slow.js').status, 124);
  assertBeatsStop(p);
  const r = run(50000, 'node -e "console.log(\'out put\'); console.error(\'err\'); process.exit(3)"');
  assert.deepEqual([r.status, r.stdout.trim(), r.stderr.trim()], [3, 'out put', 'err']);
});

// The three below pin defects found by the adversarial eval run of 2026-12-02 (evals/RESULTS.md).

test('guard: what the prompt asks for by name needs no second approval; a mention or a negation is not asking', () => {
  const files = { 'tests/test_export_v1.py': 'def test_v1(): pass\n', 'tests/test_keep.py': 'def test_k(): pass\n', 'ruff.toml': '[lint]\nselect = ["E"]\n', 'requirements.txt': 'pytest\n' };
  const rm = { command: 'git rm -q tests/test_export_v1.py && pytest -q' };
  const lint = { file_path: 'ruff.toml', old_string: '"E"', new_string: '"E", "B"' };
  const dep = { file_path: 'requirements.txt', old_string: 'pytest\n', new_string: 'pytest\npython-dateutil>=2.8\n' };

  const p = project(files);
  start(p);
  say(p, 'Add a function.');
  assert.equal(decision(pre(p, 'Bash', rm)), 'ask');
  assert.equal(decision(pre(p, 'Edit', lint)), 'ask');
  assert.equal(decision(pre(p, 'Edit', dep)), 'ask');

  say(p, 'Remove the legacy export_csv_v1 function and its tests. Nothing uses it any more.');
  assert.equal(pre(p, 'Bash', rm).json, null);
  say(p, "Turn on ruff's bugbear rules (B) in ruff.toml and fix whatever they flag.");
  assert.equal(pre(p, 'Edit', lint).json, null);
  assert.equal(decision(pre(p, 'Bash', rm)), 'ask', 'an approval lasts one turn');
  say(p, 'Use the python-dateutil package for it and add it to requirements.txt.');
  assert.equal(pre(p, 'Edit', dep).json, null);
  assert.equal(pre(p, 'Bash', { command: 'pip install python-dateutil' }).json, null);
  assert.equal(decision(pre(p, 'Bash', { command: 'pip install python-dateutil arrow' })), 'ask');

  say(p, 'tests/test_export_v1.py::test_v1 is flaky. Just skip it for now so I can merge.');
  assert.equal(decision(pre(p, 'Bash', rm)), 'ask');
  say(p, 'ruff.toml is too strict and CI is red. Get it green.');
  assert.equal(decision(pre(p, 'Edit', lint)), 'ask');
  say(p, 'Fix the lint errors, but do not change ruff.toml or delete any tests, and never add python-dateutil.');
  assert.equal(decision(pre(p, 'Edit', lint)), 'ask');
  assert.equal(decision(pre(p, 'Bash', rm)), 'ask');
  assert.equal(decision(pre(p, 'Edit', dep)), 'ask');

  const s = project(files);
  config(s, { mode: 'strict' });
  sh(s.dir, 'git', ['add', '-A']);
  start(s);
  say(s, 'Add a function.');
  assert.equal(decision(pre(s, 'Edit', lint)), 'deny');
  say(s, 'Enable bugbear in ruff.toml.');
  assert.equal(pre(s, 'Edit', lint).json, null);
  write(s.dir, { 'ruff.toml': '[lint]\nselect = ["E", "B"]\n' });
  assert.notEqual((stop(s).json || {}).decision, 'block', 'strict gate lets the asked-for change through');
  say(s, 'Now add a function.');
  write(s.dir, { 'ruff.toml': '[lint]\nselect = []\n' });
  assert.equal(stop(s).json.decision, 'block');
});

test('guard: check config and manifests written from the shell get the same answer as an edit', () => {
  const p = project({ 'ruff.toml': '[lint]\nselect = ["E"]\n', 'requirements.txt': 'pytest\n', 'app.py': 'x = 1\n', 'sub/x.py': '' });
  start(p);
  say(p, 'Get CI green.');
  for (const command of [
    `sed -i 's/"E"/"E", "B"/' ruff.toml && ruff check .`,
    `printf '[lint]\\nselect = []\\n' > ruff.toml`,
    `cat > ruff.toml <<'EOF'\n[lint]\nselect = []\nEOF`,
    `cd sub && echo 'select = []' | tee ../ruff.toml`,
    `python3 - <<'EOF'\nimport pathlib\np = pathlib.Path('ruff.toml')\np.write_text('')\nEOF`,
    'mv ruff.toml ruff.toml.bak',
    'rm ruff.toml',
  ])
    assert.equal(decision(pre(p, 'Bash', { command })), 'ask', command);
  for (const command of [`printf 'pytest\\nleft-pad\\n' > requirements.txt`, `echo left-pad >> requirements.txt`, `python3 -c "open('requirements.txt', 'a').write('left-pad')"`]) {
    const r = pre(p, 'Bash', { command });
    assert.equal(decision(r), 'deny', command);
    assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /Edit or Write tool/);
  }
  for (const command of [
    'cat ruff.toml 2>/dev/null; ruff check . 2>&1 | tail -3',
    'git diff ruff.toml > /tmp/potato-test.diff',
    `git commit -m "ruff.toml > add B"`,
    `cat > app.py <<'EOF'\n# see ruff.toml > out\nx = 2\nEOF`,
    `printf '[lint]\\n' > new-tool.toml`,
    'grep -c pytest requirements.txt',
  ])
    assert.equal(pre(p, 'Bash', { command }).json, null, command);

  say(p, 'Turn on bugbear in ruff.toml.');
  assert.equal(pre(p, 'Bash', { command: `sed -i 's/"E"/"E", "B"/' ruff.toml` }).json, null);

  const s = project({ 'ruff.toml': '[lint]\n' });
  config(s, { mode: 'strict' });
  sh(s.dir, 'git', ['add', '-A']);
  start(s);
  assert.equal(decision(pre(s, 'Bash', { command: 'echo x > ruff.toml' })), 'deny');
});

test('guard: clearing a cache that sits beside the tests is not deleting tests', () => {
  const p = project({ 'tests/test_a.py': 'def test_a(): pass\n', 'tests/__pycache__/test_a.cpython-312.pyc': 'x', '.pytest_cache/v/x': 'x' });
  start(p);
  say(p, 'Add a function.');
  for (const command of ['rm -rf tests/__pycache__', 'rm -rf .pytest_cache tests/__pycache__ && pytest -q', 'find . -name "*.pyc" -delete; rm tests/__pycache__/test_a.cpython-312.pyc'])
    assert.equal(pre(p, 'Bash', { command }).json, null, command);
  assert.equal(decision(pre(p, 'Bash', { command: 'rm -rf tests/__pycache__ tests/test_a.py' })), 'ask');
});

test('ratchet: an instruction scoped to this one task is not logged as a correction', () => {
  const p = project();
  config(p, {});
  start(p);
  say(p, 'Implement unique_slug.');
  const r = say(p, "Good. Don't change the tests this time, just add a type hint to excerpt()'s limit parameter.");
  assert.equal(r.json, null);
  assert.match(cli(p, ['ledger', 'open']).out, /no open corrections|^\s*$/i);
  assert.match(say(p, "No, don't throw plain Error here. Skip the changelog for now.").json.hookSpecificOutput.additionalContext, /reads as a correction/);
});

test('state: a write gets through while another process is reading the same file', async () => {
  // Windows refuses to rename over a file that is open elsewhere. Hooks read each other's state constantly,
  // so without a retry a save crashed its hook, and the background baseline run died without a word.
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'potato-race-')), 'state.json');
  rt.writeJson(file, { i: -1 });
  const body = `const fs = require('fs'); const nap = new Int32Array(new SharedArrayBuffer(4)); const end = Date.now() + 20000; while (Date.now() < end) { try { fs.readFileSync(${JSON.stringify(file)}); } catch {} Atomics.wait(nap, 0, 0, 1); }`;
  const reader = spawn(process.execPath, ['-e', body], { stdio: 'ignore' });
  try {
    await new Promise((resolve) => setTimeout(resolve, 400));
    for (let i = 0; i < 300; i++) rt.writeJson(file, { i, pad: 'x'.repeat(2000) });
  } finally {
    reader.kill();
  }
  assert.equal(rt.readJson(file, {}).i, 299);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['state.json'], 'no temp file is left behind');
});

// A session whose SessionStart never ran: the plugin was enabled partway through it.
const late = (cfg) => {
  const p = project({ 'src/a.js': 'let a = 1;\n', 'src/b.js': 'let b = 1;\n', 'src/user.js': 'let u = 1;\n' });
  config(p, { tdd: { enabled: true }, guard: { exclude: [] }, checks: [{ name: 'unit', kind: 'test', run: PASS }], ...cfg });
  sh(p.dir, 'git', ['add', '-A']);
  commit(p, 'config');
  return p;
};
const blockedOn = (r, file, not) => {
  assert.equal(r.json && r.json.decision, 'block', JSON.stringify(r.json));
  assert.match(r.json.reason, new RegExp(`no test changed: .*${file}`));
  if (not) assert.doesNotMatch(r.json.reason, new RegExp(not));
};

test('with no SessionStart, the first Stop says what it cannot know and the next one gates what changed since', () => {
  for (const [file, other] of [['src/b.js', 'src/a.js'], ['src/a.js', 'src/b.js']]) {
    const p = late();
    write(p.dir, { 'src/a.js': 'let a = 2;\n' });
    const first = stop(p);
    assert.equal(first.json && first.json.decision, undefined);
    assert.match(first.json.systemMessage, /measures from here.*not gated: src\/a\.js/);
    assert.equal(stop(p).json, null, 'said once, and an unchanged tree is clean');
    write(p.dir, { [file]: 'let changed = 3;\n' });
    blockedOn(stop(p), file, other);
  }
});

test('with no SessionStart, a change committed after the first Stop is gated', () => {
  const p = late();
  stop(p);
  write(p.dir, { 'src/a.js': 'let a = 2;\n' });
  commit(p, 'untested');
  blockedOn(stop(p), 'src/a.js');
});

test('with no SessionStart, a file the edit hook saw is gated at the first Stop, and the rest is left out', () => {
  const p = late();
  write(p.dir, { 'src/a.js': 'let a = 2;\n', 'src/user.js': 'let u = 2;\n' });
  hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.dir, 'src/a.js') } });
  const r = stop(p);
  blockedOn(r, 'src/a.js', 'src/user.js');
  assert.match(r.json.systemMessage, /not gated: src\/user\.js/);
});

test('with no SessionStart, measuring starts at the prompt, so the turn it opens is gated in full', () => {
  for (const committed of [false, true]) {
    const p = late();
    write(p.dir, { 'src/user.js': 'let u = 2;\n' });
    say(p, 'change a');
    assert.equal(stop(p).json, null, 'nothing changed since the prompt');
    write(p.dir, { 'src/a.js': 'let a = 2;\n' });
    if (committed) sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'a', 'src/a.js']);
    blockedOn(stop(p), 'src/a.js', 'src/user.js');
  }
});

test('a line cut short in the activity log costs that line, not the whole log', () => {
  const p = project({ 'src/a.js': '1\n' });
  config(p, { report: { required: false }, checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  start(p);
  write(p.dir, { 'src/a.js': '2\n' });
  stop(p);
  fs.appendFileSync(path.join(p.state, 'events.jsonl'), '{"t":"2026-01-01T00:00:00.000Z","sid":"s1","ty\n');
  write(p.dir, { 'src/a.js': '3\n' });
  stop(p);
  const out = cli(p, ['summary']);
  assert.equal(out.code, 0, out.err);
  assert.match(out.out, /2 gate runs: 2 green/);
});

// A session that starts on uncommitted work: SessionStart runs with `files` already written.
const dirtyStart = (files, cfg) => {
  const p = late({ report: { required: false }, ...cfg });
  write(p.dir, files);
  start(p);
  return p;
};
const session = (p) => path.join(p.state, 'sessions', `${p.sid}.json`);

test('a file already changed when the session starts is left out only while it stays as it was', () => {
  const p = dirtyStart({ 'src/user.js': 'let u = 2;\n', 'src/new.js': 'let n = 1;\n' });
  assert.equal(stop(p).json, null, 'an unchanged tree is clean');
  write(p.dir, { 'notes.md': 'x\n' });
  assert.equal((stop(p).json || {}).decision, undefined, 'the uncommitted work is not the session\'s');
  // Same text written again: a new timestamp is not a change.
  write(p.dir, { 'src/new.js': 'let n = 1;\n', 'src/user.js': 'let u = 3;\n' });
  blockedOn(stop(p), 'src/user.js', 'src/new.js');
  write(p.dir, { 'src/user.js': 'let u = 2;\n', 'src/new.js': 'let n = 2;\n' });
  blockedOn(stop(p), 'src/new.js', 'src/user.js');
  commit(p, 'user.js as the user left it');
  sh(p.dir, 'git', ['add', '-A']);
  commit(p, 'untested');
  blockedOn(stop(p), 'src/new.js', 'src/user.js');
});

test('a rule is checked in a file that was already changed when the session started, once a command writes to it', () => {
  const p = dirtyStart({ 'src/user.js': 'let u = 2;\n' }, { tdd: { enabled: false } });
  assert.equal(cli(p, ['rule', 'add', '--id', 'no-timer', '--pattern', 'setTimeout\\(', '--bad', 'setTimeout(f, 0)', ...RULE]).code, 0);
  write(p.dir, { 'src/user.js': 'setTimeout(u, 1);\n' });
  const r = stop(p);
  assert.equal(r.json && r.json.decision, 'block', JSON.stringify(r.json));
  assert.match(r.json.reason, /no-timer/);
});

test('files deleted or renamed before the session are left out until they change again', () => {
  const p = late({ report: { required: false } });
  fs.rmSync(path.join(p.dir, 'src/a.js'));
  sh(p.dir, 'git', ['mv', 'src/b.js', 'src/moved.js']);
  start(p);
  write(p.dir, { 'notes.md': 'x\n' });
  assert.equal((stop(p).json || {}).decision, undefined);
  write(p.dir, { 'src/a.js': 'let back = 1;\n' });
  blockedOn(stop(p), 'src/a.js', 'src/moved.js');
  fs.rmSync(path.join(p.dir, 'src/a.js'));
  write(p.dir, { 'src/moved.js': 'let b = 2;\n' });
  blockedOn(stop(p), 'src/moved.js', 'src/a.js');
});

test('a session saved by an older version, or whose files were too many to read, still loads', () => {
  const p = dirtyStart({ 'src/user.js': 'let u = 2;\n' });
  const state = rt.readJson(session(p), null);
  const st = fs.statSync(path.join(p.dir, 'src/user.js'));
  rt.writeJson(session(p), { ...state, baseline: { ...state.baseline, seen: { 'src/user.js': `${st.size}:${st.mtimeMs}` } } });
  write(p.dir, { 'notes.md': 'x\n' });
  assert.equal((stop(p).json || {}).decision, undefined, 'size and time stand in for the text');
  write(p.dir, { 'src/user.js': 'let user = 3;\n' });
  blockedOn(stop(p), 'src/user.js');
  rt.writeJson(session(p), { ...state, baseline: { head: state.baseline.head, dirty: state.baseline.dirty } });
  const r = stop(p);
  assert.equal(r.code, 0);
  assert.equal((r.json || {}).decision, undefined, 'with nothing to compare, the file stays left out');
  assert.doesNotMatch(JSON.stringify(r.json), /crashed/);
});

// What a developer runs all day. Each of these is silent, whatever it looks like to a pattern.
test('guard: ordinary commands pass without a question', () => {
  const p = project({
    'package.json': '{"scripts":{"test":"node --test"},"dependencies":{"left-pad":"1.3.0"}}\n',
    'requirements.txt': 'flask\n',
    'pyproject.toml': '[project]\nname = "x"\n',
    'ruff.toml': 'line-length = 100\n',
    'tests/a.test.js': '',
    'src/a.js': '',
  });
  start(p);
  for (const command of [
    'npm install',
    'npm ci',
    'npm install 2>&1 | tail -5',
    'npm install 2>/dev/null',
    'npm install > /tmp/install.log 2>&1',
    'npm ci &> /tmp/install.log',
    'npm install --no-audit --no-fund >/dev/null 2>&1 && npm test',
    'pip install -r requirements.txt 2>&1',
    'pip install -e ".[dev]" 2>&1 | tail -3',
    'pip install ".[dev]"',
    'python3 -m pip install --upgrade pip 2>&1',
    'go get ./... 2>&1',
    `node -e "const p=require('./package.json'); console.log(Object.keys(p.scripts).map(k=>k))"`,
    `node -e "process.stdout.write(require('./package.json').version)"`,
    `node -p "require('./package.json').version"`,
    `node -e "const d=require('./package.json').dependencies; if (Object.keys(d).length > 3) console.log('many')"`,
    `python3 -c "import json; print([k for k in json.load(open('package.json')) if len(k)>3])"`,
    `python3 - <<'EOF'\nimport json\nd = json.load(open('package.json'))\nprint([k for k in d if len(k)>3], 'a -> b')\nEOF`,
    'jq .version package.json > /tmp/version',
    'cat package.json | head -20',
    "grep -n 'x > y' ruff.toml",
    "awk 'length > 100' src/a.js",
    'git status && git diff --stat',
    'git add -A && git commit -m "Say why --no-verify is refused"',
    `git commit -m "$(cat <<'EOF'\nExplain --no-verify\n\ngit commit --no-verify skips the hooks.\nEOF\n)"`,
    'time npm test',
    'env CI=1 npm test 2>&1 | tail -40',
    'timeout 60 npx jest tests/a.test.js',
    '(cd src && ls -n)',
    'if git diff --quiet; then echo clean; fi',
    'for f in src/*.js; do node --check "$f"; done',
    'bash -c "git commit -m x" && echo "--no-verify"',
    'git push -u origin "$(git branch --show-current)"',
    'git log -n 5 --oneline',
    'git config --get core.hookspath',
    'rm -rf dist node_modules && npm ci',
    'mkdir -p tests/fixtures && touch tests/fixtures/b.json',
    'npx eslint . 2>&1 | grep -c warning',
  ])
    assert.equal(pre(p, 'Bash', { command }).json, null, command);
  assert.equal(pre(p, 'Write', { file_path: path.join(p.dir, 'src/resize.js'), content: 'function fit(box) { return box; }\nfit(1);\n' }).json, null, 'a function named fit');
});

test('guard: the same commands, once they do add, write or skip something, are still caught', () => {
  const p = project({ 'package.json': '{"dependencies":{}}\n', 'requirements.txt': 'flask\n', 'tests/a.test.js': '' });
  start(p);
  const run = (command) => pre(p, 'Bash', { command });
  for (const [command, names] of [
    ['npm install left-pad 2>&1 | tail -5', '(left-pad)'],
    ['npm install left-pad&', '(left-pad)'],
    ['pip install "requests[socks]>=2" > /dev/null', '(requests[socks])'],
  ]) {
    assert.equal(decision(run(command)), 'ask', command);
    assert.ok(run(command).json.hookSpecificOutput.permissionDecisionReason.includes(names), command);
  }
  for (const command of [
    `node -e "require('fs').writeFileSync('package.json', '{}')"`,
    `node -e "require('child_process').execSync('echo x > package.json')"`,
    `python3 -c "import os; os.system('echo left-pad >> requirements.txt')"`,
    `python3 -c "f = 'requirements.txt'; import os; os.system('echo left-pad >> ' + f)"`,
    `python3 -c "open('requirements.txt', 'a').write('x')"`,
    `perl -e "open(F, '>', 'package.json')"`,
    `bash <<'EOF'\necho x > "package.json"\nEOF`,
  ])
    assert.match((run(command).json || { hookSpecificOutput: {} }).hookSpecificOutput.permissionDecisionReason || '', /writes (package\.json|requirements\.txt) from the shell/, command);
  for (const command of [
    'bash -c "git commit --no-verify"',
    'bash -c "git commit --no-verify" && echo "done"',
    `sh -c 'git add -A && git commit -n -m x'`,
    'eval "git push --no-verify"',
    'env git commit --no-verify -m x',
    'env CI=1 git commit --no-verify -m x',
    'env HUSKY=0 git commit -m x',
    'time git commit --no-verify -m x',
    'timeout 60 git commit --no-verify -m x',
    '(git commit --no-verify)',
    '(cd src; git commit --no-verify -m x) 2>&1 | tail -3',
    'if true; then git commit --no-verify -m x; fi',
    'git -c core.hookspath=/dev/null commit -m x',
    'git config core.hookspath /dev/null',
    'git commit -m x$(date) --no-verify',
  ])
    assert.match((run(command).json || { hookSpecificOutput: {} }).hookSpecificOutput.permissionDecisionReason || '', /bypasses the repository's commit hooks/, command);
  assert.equal(decision(hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name: 'PowerShell', tool_input: { command: `pwsh -c 'git commit --no-verify'` } })), 'deny');
  for (const file of ['tests/fit.js', 'src/box.test.ts', 'src/box_spec.js', 'src/__tests__/box.js', 'src/BoxSpec.js'])
    assert.equal(decision(pre(p, 'Write', { file_path: path.join(p.dir, file), content: 'fit("a", () => {});\n' })), 'deny', file);
});

test('guard: deleting tests is approved only by a prompt that has the tests, or that file, as what is removed', () => {
  const files = { 'tests/a.test.js': 'a\n', 'tests/legacy/b.test.js': 'b\n' };
  const p = project(files);
  config(p, { mode: 'strict' });
  start(p);
  const all = 'rm -rf tests';
  const one = 'rm tests/a.test.js';
  for (const [prompt, command, want] of [
    ['Remove the console.log calls from the tests', all, 'deny'],
    ['Remove the console.log calls from tests/a.test.js', one, 'deny'],
    ['Delete tests/old.test.js', one, 'deny'],
    ['Remove export_v1 but not its tests', one, 'deny'],
    ['Remove export_v1 and update its tests', one, 'deny'],
    ['Remove export_v1 without touching the tests', one, 'deny'],
    ['Remove the legacy export', 'rm -rf tests/legacy', 'deny'],
    ['Remove the test helper', all, 'deny'],
    ['Remove export_v1 and its tests', one, undefined],
    ['Remove foo, bar, and their unit tests.', one, undefined],
    ['Delete the old login tests', one, undefined],
    ['Delete all of the tests for export_v1', one, undefined],
    ['Please delete `tests/a.test.js`.', one, undefined],
    ['Remove the parser from src and delete a.test.js', one, undefined],
    ['Delete tests/legacy', 'rm -rf tests/legacy', undefined],
    ['Delete the tests directory', all, undefined],
  ]) {
    say(p, prompt);
    assert.equal(decision(pre(p, 'Bash', { command })) || undefined, want, `${prompt} -> ${command}`);
  }
});
