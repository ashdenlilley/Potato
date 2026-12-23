'use strict';
// The Notion token reaches the process that sends the summary and nothing else potato starts. Each test runs the
// real hook with a dummy token and has what the hook starts write its environment down.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT, project, write, hook, cli, start, config, sh } = require('./helpers');

const DUMMY = 'ntn_dummy_token';
const PAGE = '0123456789abcdef0123456789abcdef';
const WIN = process.platform === 'win32';
const OPTIONS = {
  CLAUDE_PLUGIN_OPTION_NOTION_SUMMARIES: 'true',
  CLAUDE_PLUGIN_OPTION_NOTION_PAGE: PAGE,
  CLAUDE_PLUGIN_OPTION_NOTION_TOKEN: DUMMY,
  KEPT_FOR_CHECKS: 'kept',
};
const COMMIT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' };

// A script that appends `<name> <its environment as JSON>` to a file outside the repository.
function recorder(p) {
  p.seen = path.join(p.state, 'seen.txt');
  p.record = path.join(p.state, 'record.js');
  fs.writeFileSync(p.record, `require('fs').appendFileSync(${JSON.stringify(p.seen)}, process.argv[2] + ' ' + JSON.stringify(process.env) + '\\n');\n`);
  return (name) => `node "${p.record.replace(/\\/g, '/')}" ${name}`;
}

// A git ahead of the real one on PATH that records each call. A script cannot stand in for git.exe on Windows.
function recordGit(p) {
  if (WIN) return {};
  const real = sh(p.dir, 'sh', ['-c', 'command -v git']).trim();
  const bin = path.join(p.state, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n"${process.execPath}" "${p.record}" git\nexec "${real}" "$@"\n`, { mode: 0o755 });
  return { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}

const seen = (p) =>
  (fs.existsSync(p.seen) ? fs.readFileSync(p.seen, 'utf8') : '')
    .split('\n')
    .slice(0, -1)
    .map((l) => ({ name: l.slice(0, l.indexOf(' ')), env: JSON.parse(l.slice(l.indexOf(' ') + 1)) }));

function assertClean(p, names) {
  const all = seen(p);
  for (const n of names) assert.ok(all.some((s) => s.name === n), `${n} ran`);
  for (const s of all) {
    assert.ok(!JSON.stringify(s.env).includes(DUMMY), `${s.name} can read the token`);
    assert.equal(s.env.KEPT_FOR_CHECKS, 'kept', `${s.name} keeps the rest of the environment`);
  }
}

async function until(ok, what) {
  for (const end = Date.now() + 20000; !ok(); await new Promise((r) => setTimeout(r, 50))) assert.ok(Date.now() < end, `timed out: ${what}`);
}

async function notion(fn) {
  const got = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      got.push(req.headers.authorization);
      res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`, got);
  } finally {
    server.close();
  }
}

// cli() blocks this process, and with it the server above.
const publish = (p, extra) =>
  new Promise((resolve) => {
    const env = { ...process.env, POTATO_STATE_DIR: p.state, ...extra };
    delete env.CLAUDE_PROJECT_DIR;
    const c = spawn(process.execPath, [path.join(ROOT, 'cli', 'potato.js'), 'summary', '--publish'], { cwd: p.dir, env });
    let err = '';
    c.stderr.on('data', (d) => (err += d));
    c.stdout.resume();
    c.on('close', (code) => resolve({ code, err }));
  });

test('token: checks, edit sensors, the baseline run, doctor --rules and git do not inherit it, however its name is cased', async () => {
  const p = project({ 'src/a.js': 'let a;\n', 'eslint.config.js': 'module.exports = [];\n', 'package.json': '{"private":true}' });
  const cmd = recorder(p);
  // eslint is detected from the project and run by argv; a configured sensor goes through the shell.
  write(p.dir, { 'node_modules/.bin/eslint': `#!/usr/bin/env node\nrequire(${JSON.stringify(p.record)});\n`, 'node_modules/.bin/eslint.cmd': `@node "${p.record}" %*\r\n` });
  fs.chmodSync(path.join(p.dir, 'node_modules/.bin/eslint'), 0o755);
  const env = { ...OPTIONS, ...recordGit(p), claude_plugin_option_notion_token: DUMMY };
  const edit = (text) => {
    write(p.dir, { 'src/a.js': text });
    hook(p, 'potato-sense.js', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.dir, 'src/a.js') } }, env);
  };

  config(p, { checks: [] });
  edit('let b;\n');
  assert.ok(seen(p).some((s) => /a\.js$/.test(s.name)), 'the detected sensor ran');

  config(p, { checks: [{ name: 'unit', kind: 'test', run: cmd('check') }], onEdit: [{ name: 'own', glob: '**/*.js', run: `${cmd('sensor')} {file}` }], gate: { preexisting: 'report' } });
  start(p, env);
  await until(() => seen(p).some((s) => s.name === 'check'), 'the baseline run');
  const before = seen(p).filter((s) => s.name === 'check').length;
  edit('let c;\n');
  hook(p, 'potato-gate.js', { hook_event_name: 'Stop', stop_hook_active: false }, env);
  assert.ok(seen(p).filter((s) => s.name === 'check').length > before, 'the gate ran the check');
  cli(p, ['doctor', '--rules'], env);
  assertClean(p, ['check', 'sensor', '--print-config'].concat(WIN ? [] : 'git'));
});

test("token: the loop's driver and its claude sessions do not inherit it", async () => {
  const p = project();
  recorder(p);
  config(p, {});
  sh(p.dir, 'git', ['add', '-A']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'config']);
  const fake = path.join(p.state, 'fake-claude.js');
  fs.writeFileSync(fake, `process.argv[2] = 'claude';\nrequire(${JSON.stringify(p.record)});\n`);
  const r = hook(p, 'potato-prompt.js', { hook_event_name: 'UserPromptSubmit', prompt: '/potato loop-indestructible --max-cost 9' }, { ...OPTIONS, ...COMMIT, ...recordGit(p), POTATO_CLAUDE: fake, POTATO_LOOP_BACKOFF_MS: '1' });
  assert.match(r.json.reason, /driver pid \d+/);
  await until(() => /loop ended/.test(fs.readFileSync(path.join(p.state, 'loop.log'), 'utf8')), 'the loop');
  assertClean(p, WIN ? ['claude'] : ['claude', 'git']);
});

test('token: the session-end summary is sent with it, and not once the option is off', async () => {
  const p = project();
  fs.writeFileSync(path.join(p.state, 'events.jsonl'), JSON.stringify({ type: 'gate', result: 'green', sid: p.sid }) + '\n');
  await notion(async (api, got) => {
    const env = { ...OPTIONS, POTATO_NOTION_API: api };
    hook(p, 'potato-end.js', { hook_event_name: 'SessionEnd' }, { ...env, CLAUDE_PLUGIN_OPTION_NOTION_SUMMARIES: 'false' });
    hook(p, 'potato-end.js', { hook_event_name: 'SessionEnd' }, env);
    await until(() => got.length, 'the summary');
    await until(() => /"type":"notion"/.test(fs.readFileSync(path.join(p.state, 'events.jsonl'), 'utf8')), 'the sender to finish');
    assert.deepEqual(got, [`Bearer ${DUMMY}`], 'sent once, by the session that had publishing on');
  });
});

test('summary --publish: a NOTION_TOKEN of the user is never used, and the message leads to the connector', async () => {
  const p = project();
  start(p, OPTIONS);
  await notion(async (api, got) => {
    // As in a session's own shell: no plugin option is set there.
    const r = await publish(p, { NOTION_TOKEN: DUMMY, POTATO_NOTION_API: api });
    assert.equal(r.code, 1);
    assert.match(r.err, new RegExp(`no Notion token here.*hooks only.*append the markdown above to the Notion page ${PAGE} with a Notion connector`));
    const on = await publish(p, { ...OPTIONS, CLAUDE_PLUGIN_OPTION_NOTION_TOKEN: '', NOTION_TOKEN: DUMMY, POTATO_NOTION_API: api });
    assert.match(on.err, /no Notion token here/);
    assert.deepEqual(got, []);
  });
});

test('summary --publish: turning the option off counts at once, whatever the last session start saw', async () => {
  const p = project();
  start(p, OPTIONS);
  // What earlier versions saved.
  fs.writeFileSync(path.join(p.state, 'notion.json'), JSON.stringify({ enabled: true, page: PAGE }));
  await notion(async (api, got) => {
    for (const off of ['false', '']) {
      const r = await publish(p, { ...OPTIONS, CLAUDE_PLUGIN_OPTION_NOTION_SUMMARIES: off, POTATO_NOTION_API: api });
      assert.equal(r.code, 1);
      assert.match(r.err, /publishing to Notion is off/);
      assert.doesNotMatch(r.err, /connector/, 'off is not an invitation to publish another way');
    }
    assert.deepEqual(got, []);
  });
});

test('token: no hook or command writes it to disk', () => {
  const p = project();
  config(p, { checks: [{ name: 'unit', kind: 'test', run: 'node -e "console.log(JSON.stringify(process.env)); process.exit(1)"' }] });
  start(p, OPTIONS);
  write(p.dir, { 'a.js': 'let a;\n' });
  hook(p, 'potato-gate.js', { hook_event_name: 'Stop', stop_hook_active: false }, OPTIONS);
  cli(p, ['summary', '--publish', '--page', 'none'], OPTIONS);
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : [path.join(dir, d.name)]));
  const all = files(p.state).concat(files(path.join(p.dir, '.potato')));
  assert.ok(all.some((f) => /unit\.log$/.test(f)), 'the failing check left a log');
  for (const f of all) assert.ok(!fs.readFileSync(f, 'utf8').includes(DUMMY), f);
});
