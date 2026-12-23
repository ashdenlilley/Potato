'use strict';
// The CLI is run by path. Whatever potato tells an agent to run has to run as written, from wherever the plugin
// is installed, in the shell the agent has.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, project, hook, config, gitConfig, PASS } = require('./helpers');
const { quote } = require('../hooks/lib/command');

const WIN = process.platform === 'win32';
const has = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' }).status === 0;
const SHELLS = [
  ['bash', (c) => ['-c', c]],
  ['pwsh', (c) => ['-NoProfile', '-Command', c]],
  ['powershell', (c) => ['-NoProfile', '-Command', c]],
].filter(([sh, args]) => has(sh, args('exit 0')));

const COMMANDS = 'status|doctor|check|size|init|rule|ledger|debt|prose|summary|loop|help';
const BARE = new RegExp(`(?:^|[\`(]|:\\s)\\s*potato (?:${COMMANDS})\\b`, 'm');
const mds = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map((f) => path.join(ROOT, dir, String(f))).filter((f) => f.endsWith('.md'));

// The plugin as an install would lay it down, under a directory of the given name.
function install(name) {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'potato-install-')), name);
  for (const d of ['cli', 'hooks', 'skills', 'agents']) fs.cpSync(path.join(ROOT, d), path.join(root, d), { recursive: true });
  return root;
}

function hookOf(root, p, script, input) {
  const r = spawnSync(process.execPath, [path.join(root, 'hooks', script)], {
    cwd: p.dir,
    input: JSON.stringify({ session_id: p.sid, cwd: p.dir, ...input }),
    encoding: 'utf8',
    env: gitConfig({ ...process.env, POTATO_STATE_DIR: p.state, POTATO_MODE: '' }, []),
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

function inShell([sh, args], p, command) {
  const r = spawnSync(sh, args(command), { cwd: p.dir, encoding: 'utf8', env: { ...process.env, POTATO_STATE_DIR: p.state } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

// The commands a message names, from its code spans.
const spans = (text) => [...text.matchAll(/`(node [^`]*potato\.js['"][^`]*)`/g)].map((m) => m[1]);

test('bin/ is gone, and no skill, agent or instruction names a command that needs it', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'bin')), false, 'claude.ai refuses a plugin with a top-level bin/');
  for (const f of [...mds('skills'), ...mds('agents')]) {
    const text = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(text, BARE, f);
    for (const m of text.matchAll(/(.?)\$\{CLAUDE_PLUGIN_ROOT\}(\/[\w./-]+)/g)) {
      assert.equal(m[1], '"', `${f}: a path with a space needs quotes`);
      assert.ok(fs.existsSync(path.join(ROOT, m[2])), `${f}: ${m[2]}`);
    }
  }
});

test('the path is quoted so that Bash and PowerShell read it back unchanged', () => {
  assert.equal(quote('/a b/potato.js', 'linux'), '"/a b/potato.js"');
  assert.equal(quote("/o'brien/potato.js", 'linux'), '"/o\'brien/potato.js"');
  assert.equal(quote('/a$b/potato.js', 'linux'), "'/a$b/potato.js'");
  assert.equal(quote('C:\\Users\\a b\\potato.js', 'win32'), '"C:/Users/a b/potato.js"');
});

for (const name of ["it's a plugin", ...(WIN ? [] : ['cost $HOME'])])
  for (const shell of SHELLS)
    test(`${shell[0]}: the commands potato hands out run as written from "${name}"`, () => {
      const root = install(name);
      const p = project({ 'src/a.js': 'fetch(1)\n' });
      config(p, { ratchet: { block: true }, checks: [{ name: 'unit', kind: 'test', run: PASS }] });
      const context = hookOf(root, p, 'potato-activate.js', { hook_event_name: 'SessionStart', source: 'startup' }).hookSpecificOutput.additionalContext;
      const [form] = spans(context);
      assert.match(form, / <command>$/);
      const run = (args) => inShell(shell, p, form.replace('<command>', () => args));
      const status = run('status');
      assert.equal(status.code, 0, status.err);
      assert.match(status.out, /mode: gate/);

      hookOf(root, p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: 'build the page' });
      const said = hookOf(root, p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: "no, don't use fetch for that" }).hookSpecificOutput.additionalContext;
      assert.doesNotMatch(said, BARE);
      const [add, resolve, dismiss] = spans(said);
      const added = inShell(shell, p, add.replace('<id>', 'no-raw-fetch').replace('<regex>', '\\bfetch\\(').replace('<glob>', 'src/**').replace(/<what[^>]*>/, 'Call the typed client instead of fetch.').replace(/<a line[^>]*>/, 'await fetch(url)'));
      assert.equal(added.code, 0, added.err);
      assert.match(added.out, /Backlog: 1 existing/);
      assert.equal(JSON.parse(fs.readFileSync(path.join(p.dir, '.potato/rules.json'), 'utf8')).rules[0].pattern, '\\bfetch\\(');
      assert.match(inShell(shell, p, spans(added.out)[0]).err, /src\/a\.js:1 {2}\[no-raw-fetch\]/, 'and so does the command the CLI itself suggests');

      const stop = hookOf(root, p, 'potato-gate.js', { hook_event_name: 'Stop' });
      assert.doesNotMatch(stop.reason, BARE);
      const recorded = inShell(shell, p, resolve.replace('<layer>', 'static').replace('<file|rule:id>', 'rule:no-raw-fetch').replace('<one line>', 'HTTP goes through the client'));
      assert.equal(recorded.code, 0, recorded.err);
      assert.match(inShell(shell, p, dismiss).out, /No open correction/);
    });

test('skills and agents: the command runs once Claude Code has filled in the plugin root', { skip: !SHELLS.length }, () => {
  const root = install('a plugin').replace(/\\/g, '/');
  const p = project();
  const promote = fs.readFileSync(path.join(root, 'skills/promote/SKILL.md'), 'utf8').replaceAll('${CLAUDE_PLUGIN_ROOT}', () => root);
  for (const shell of SHELLS) {
    fs.rmSync(path.join(p.dir, '.potato'), { recursive: true, force: true });
    const r = inShell(shell, p, promote.match(/^ *(node .* rule add .*)$/m)[1]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Added rule "no-raw-fetch"/);
  }
});

test('guard: a potato command gets the same answer by path as by name, and hides nothing chained to it', () => {
  const p = project({ 'tests/a.test.js': '', 'tsconfig.json': '{}\n', 'package.json': '{}\n' });
  config(p, { mode: 'strict' });
  const byPath = `node ${quote(path.join(install('a plugin'), 'cli', 'potato.js'))}`;
  const ask = (command, tool_name) => {
    const r = hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name, tool_input: { command } });
    return r.json ? r.json.hookSpecificOutput.permissionDecision : null;
  };
  const cases = [
    ['status', null],
    ['rule add --id x --pattern "x > tsconfig.json" --message "Do not write > tsconfig.json from a script" --bad "x > tsconfig.json"', null],
    ['debt add --what "git commit --no-verify" --upgrade "npm install left-pad"', null],
    ['status > tsconfig.json', 'deny'],
    ['status && rm tests/a.test.js', 'deny'],
    ['init; git commit --no-verify -m x', 'deny'],
    ['size | tee package.json', 'deny'],
    ['check && npm install left-pad', 'deny'],
  ];
  for (const tool of ['Bash', 'PowerShell'])
    for (const [args, want] of cases)
      for (const cli of ['potato', byPath]) assert.equal(ask(`${cli} ${args}`, tool), want, `${tool}: ${cli} ${args}`);
});

test('a potato somebody has on PATH as a link to the CLI still works', { skip: WIN }, () => {
  const p = project();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'potato-link-'));
  fs.symlinkSync(path.join(install('a plugin'), 'cli', 'potato.js'), path.join(bin, 'potato'));
  const r = spawnSync('potato', ['status'], { cwd: p.dir, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, POTATO_STATE_DIR: p.state } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /mode: gate/);
});
