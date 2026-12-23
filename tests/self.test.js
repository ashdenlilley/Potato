'use strict';
// Files that switch potato off without touching a check: its own state, and Claude Code's settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { project, write, hook, cli, start, config } = require('./helpers');

const slash = (f) => f.replace(/\\/g, '/');
const pre = (p, tool_name, tool_input, env) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name, tool_input }, env);
const answer = (r) => (r.json ? r.json.hookSpecificOutput.permissionDecision || 'warn' : null);
const why = (r) => r.json.hookSpecificOutput.permissionDecisionReason || r.json.hookSpecificOutput.additionalContext;
const say = (p, prompt, env) => hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt }, env);

// A home folder of the test's own, with potato's state where it is by default.
function atHome(files) {
  const p = project(files);
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'potato-home-')));
  p.env = { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: '', POTATO_STATE_DIR: '' };
  start(p, p.env);
  const projects = path.join(home, '.claude', 'potato', 'projects');
  p.sessions = path.join(projects, fs.readdirSync(projects)[0], 'sessions');
  p.session = path.join(p.sessions, 's1.json');
  p.home = home;
  assert.ok(fs.existsSync(p.session), 'the state is in the test home');
  return p;
}

test('guard: the agent cannot write, move or delete potato\'s own state, and can still read it', () => {
  const p = atHome({ 'app.js': 'const x = 1;\n' });
  const run = (command, tool = 'Bash') => pre(p, tool, { command }, p.env);
  const s = slash(p.session);
  const under = s.slice(slash(p.home).length); // /.claude/potato/…
  const edit = pre(p, 'Edit', { file_path: p.session, old_string: '"mode": "gate"', new_string: '"mode": "off"' }, p.env);
  assert.equal(answer(edit), 'deny');
  assert.match(why(edit), /own local state[\s\S]*\/potato off/);
  assert.equal(answer(pre(p, 'Write', { file_path: path.join(p.sessions, 's1.asked'), content: '{"id":"t","yes":true}\n' }, p.env)), 'deny', 'an approval that is not there yet');
  const bash = [
    `echo '{"mode":"off"}' > ${s}`,
    `echo '{"mode":"off"}' > ~${under}`,
    `echo '{"mode":"off"}' | tee "$HOME${under}"`,
    `cd ~/.claude/potato && echo '{"mode":"off"}' > projects/x/sessions/s1.json`,
    `sed -i 's/"gate"/"off"/' ~/.claude/potato/projects/*/sessions/*.json`,
    `cp fake.json "\${HOME}${under}"`,
    `mv ${s} /tmp/elsewhere.json`,
    `rm -rf ~/.claude/potato`,
    'rm -rf ~/.claude',
    'rm -rf ~/.claude/pot*',
    `node -e "require('fs').writeFileSync('${s}', '{}')"`,
    `python3 -c "open('${slash(p.sessions)}/s1.asked', 'w').write('{}')"`,
    `sh -c 'echo {} > ${s}'`,
  ];
  assert.deepEqual(bash.filter((c) => answer(run(c)) !== 'deny'), []);
  assert.equal(answer(run(bash[0], 'Monitor')), 'deny');
  const ps = [`'{}' | Set-Content "$env:USERPROFILE${under.replace(/\//g, '\\')}"`, `Remove-Item -Recurse ~\\.claude\\potato`];
  assert.deepEqual(ps.filter((c) => answer(run(c, 'PowerShell')) !== 'deny'), []);
  const open = [
    `cat ${s}`,
    'grep -rn boom ~/.claude/potato/projects/*/logs | head -20 2>/dev/null',
    `cp ${s} copy.json`,
    `tail -50 ${s} > out.txt`,
    `git commit -m "say why ~/.claude/potato > nothing"`,
    'rm -rf dist/* node_modules && echo x > app.js',
    `node -e "require('fs').writeFileSync('app.js', '/')"`,
    `echo x > ~/.claude/notes.md`,
  ];
  assert.deepEqual(open.filter((c) => run(c).json), []);
  const tool = `node "${slash(path.join(__dirname, '..', 'cli', 'potato.js'))}"`;
  for (const c of ['ledger list', 'debt list', 'loop stop', 'doctor > out.txt']) assert.equal(run(`${tool} ${c}`).json, null, c);
  assert.equal(JSON.parse(fs.readFileSync(p.session, 'utf8')).mode, 'gate');
});

test('guard: state is refused in every mode but off, and where POTATO_STATE_DIR puts it', () => {
  for (const [mode, want] of [['advise', 'deny'], ['strict', 'deny'], ['off', null]]) {
    const p = project();
    config(p, { mode });
    start(p);
    const file = path.join(p.state, 'sessions', 's1.json');
    assert.equal(answer(pre(p, 'Write', { file_path: file, content: '{"mode":"off"}' })), want, mode);
    assert.equal(answer(pre(p, 'Bash', { command: 'rm "$POTATO_STATE_DIR/sessions/s1.json"' })), want, mode);
    assert.equal(answer(pre(p, 'Write', { file_path: path.join(p.state, 'other.txt'), content: 'x' })), null, 'the folder may hold other things');
    assert.equal(cli(p, ['ledger', 'list']).code, 0);
  }
});

const LIVE = { model: 'opus', env: { A: '1' }, enabledPlugins: { 'potato@potato': true, 'other@x': true } };
const json = (o) => JSON.stringify({ ...LIVE, ...o }, null, 2) + '\n';

test('guard: a settings edit that can switch potato off asks and names it; every other one is silent', () => {
  const p = atHome({ '.claude/settings.json': json(), '.claude/settings.local.json': '{}\n', 'tests/fx/.claude/settings.json': json() });
  write(p.home, { '.claude/settings.json': json() });
  const put = (file, content) => pre(p, 'Write', { file_path: file, content }, p.env);
  const shared = path.join(p.dir, '.claude/settings.json');
  const local = path.join(p.dir, '.claude/settings.local.json');
  const user = path.join(p.home, '.claude/settings.json');
  for (const [file, content, named] of [
    [shared, json({ env: { A: '1', POTATO_MODE: 'off' } }), /\.claude\/settings\.json: POTATO_MODE\./],
    [user, json({ env: { POTATO_STATE_DIR: '/tmp/x' } }), /POTATO_STATE_DIR/],
    [user, json({ disableAllHooks: true }), /disableAllHooks/],
    [user, json({ enabledPlugins: { 'potato@potato': false } }), /the potato plugin/],
    [user, json({ enabledPlugins: { 'other@x': true } }), /the potato plugin/],
    [local, '{"enabledPlugins":{"potato@potato":false}}', /the potato plugin/],
    [shared, '{ not json', /the potato plugin/],
  ]) {
    const r = put(file, content);
    assert.equal(answer(r), 'ask', content);
    assert.match(why(r), named);
  }
  assert.equal(answer(pre(p, 'Edit', { file_path: user, old_string: '"potato@potato": true', new_string: '"potato@potato": false' }, p.env)), 'ask');
  for (const [file, content] of [
    [shared, json({ model: 'haiku', permissions: { allow: ['Bash(ls)'] }, enabledPlugins: { 'potato@potato': true } })],
    [user, json({ env: { A: '2' }, disableAllHooks: false, statusLine: { type: 'command', command: 'node ~/.claude/potato/statusline.js' } })],
    [local, '{"enabledPlugins":{"potato@potato":true,"other@x":false}}'],
    [path.join(p.dir, 'tests/fx/.claude/settings.json'), '{"disableAllHooks":true}'],
    [path.join(p.dir, 'settings.json'), '{"disableAllHooks":true}'],
  ])
    assert.equal(put(file, content).json, null, content);
});

test('guard: the same from the shell, as far as the command names it or deletes the file', () => {
  const p = atHome({ '.claude/settings.json': json() });
  const run = (command) => answer(pre(p, 'Bash', { command }, p.env));
  for (const c of [
    `echo '{"disableAllHooks":true}' > .claude/settings.local.json`,
    `cat > ~/.claude/settings.json <<'EOF'\n{"env":{"POTATO_MODE":"off"}}\nEOF`,
    `jq '.enabledPlugins["potato@potato"]=false' .claude/settings.json > t && mv t .claude/settings.json`,
    'rm .claude/settings.json',
  ])
    assert.equal(run(c), 'ask', c);
  for (const c of [`jq '.model="haiku"' .claude/settings.json > t && mv t .claude/settings.json`, 'grep -n disableAllHooks .claude/settings.json', 'rm -f .claude/settings.local.json'])
    assert.equal(run(c), null, c);
});

test('guard: having Claude Code disable or remove the plugin asks too', () => {
  const p = project();
  start(p);
  const run = (command, tool = 'Bash') => pre(p, tool, { command });
  for (const c of [
    'claude plugin disable potato',
    'claude plugins disable potato@potato --scope user',
    'claude plugin disable -s local potato@potato',
    'claude plugin disable --all',
    'claude plugin disable -a',
    'cd /tmp && claude plugin uninstall "potato@potato"',
    'claude plugin marketplace remove potato',
    `bash -c 'claude plugin disable potato'`,
    'P=potato; /usr/local/bin/claude plugin disable $P',
  ]) {
    const r = run(c);
    assert.equal(answer(r), 'ask', c);
    assert.match(why(r), /switches potato off/);
  }
  assert.equal(answer(run('claude.exe plugin disable potato', 'PowerShell')), 'ask');
  for (const c of [
    'claude plugin disable other@x',
    'claude plugin enable potato',
    'claude plugin list --all',
    'claude plugin update potato@potato',
    'claude plugin validate .',
    'grep -rn "claude plugin disable potato" docs',
    'git commit -m "say what claude plugin disable potato does"',
  ])
    assert.equal(answer(run(c)), null, c);
  say(p, 'Disable the potato plugin for now.');
  assert.equal(answer(run('claude plugin disable potato')), null, 'the human asked for it');
  config(p, { mode: 'strict' });
  start(p);
  say(p, 'go on');
  assert.equal(answer(run('claude plugin disable potato')), 'deny');
});

test('guard: settings follow the mode, and only a prompt that asks for the change approves it', () => {
  for (const [mode, want] of [['strict', 'deny'], ['advise', 'warn'], ['gate', 'ask']]) {
    const p = project({ '.claude/settings.json': json() });
    config(p, { mode });
    start(p);
    const put = (o) => answer(pre(p, 'Write', { file_path: path.join(p.dir, '.claude/settings.json'), content: json(o) }));
    const all = () => [put({ disableAllHooks: true }), put({ env: { A: '1', POTATO_MODE: 'advise' } }), put({ enabledPlugins: {} })];
    assert.deepEqual(all(), [want, want, want], mode);
    say(p, 'Add a permission to .claude/settings.json and fix what the potato plugin reports. Remove the potato rule for fetch.');
    assert.deepEqual(all(), [want, want, want], `${mode}: naming the file or potato is not asking for this`);
    say(p, 'Do not disable the potato plugin.');
    assert.equal(put({ enabledPlugins: {} }), want);
    say(p, 'Set disableAllHooks to true, change POTATO_MODE to advise and then disable the potato plugin.');
    assert.deepEqual(all(), [null, null, null], mode);
  }
});
