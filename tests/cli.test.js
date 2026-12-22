'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { ROOT, project, write, cli, config, sh, PASS, FAIL } = require('./helpers');

test('rule add refuses rules that would not work or would not teach', () => {
  const p = project();
  const base = ['rule', 'add', '--id', 'no-timer', '--pattern', 'setTimeout\\('];
  assert.match(cli(p, [...base, '--message', 'bad']).err, /what to do instead/);
  assert.match(cli(p, [...base, '--message', 'Await the event instead of a timer.', '--bad', 'await x']).err, /would miss/);
  assert.match(cli(p, [...base, '--message', 'Await the event instead of a timer.', '--good', 'setTimeout(f)']).err, /flag correct code/);
  assert.match(cli(p, ['rule', 'add', '--id', 'x', '--pattern', '(', '--message', 'Await the event instead of a timer.']).err, /not a valid regular expression/);
  assert.match(cli(p, [...base, '--message', 'Await the event instead of a timer.']).err, /--bad is required/, 'a rule is proven against one bad line before it is saved');
  assert.equal(cli(p, [...base, '--message', 'Await the event instead of a timer.', '--bad', 'setTimeout(f, 0)']).code, 0);
  assert.match(cli(p, [...base, '--message', 'Await the event instead of a timer.']).err, /already exists/);
  assert.match(cli(p, ['rule', 'list']).out, /no-timer/);
});

test('rule add reports the backlog; check gates only new lines; --all shows the rest', () => {
  const p = project({ 'src/old.js': 'setTimeout(a, 1);\n' });
  const add = cli(p, ['rule', 'add', '--id', 'no-timer', '--pattern', 'setTimeout\\(', '--paths', 'src/**', '--message', 'Await the event instead of a timer.', '--bad', 'setTimeout(f, 0)']);
  assert.match(add.out, /Backlog: 1 existing line/);
  assert.equal(cli(p, ['check']).code, 0);
  write(p.dir, { 'src/new.js': 'setTimeout(b, 2);\n' });
  const changed = cli(p, ['check']);
  assert.equal(changed.code, 1);
  assert.match(changed.err, /src\/new\.js:1/);
  assert.doesNotMatch(changed.err, /old\.js/);
  sh(p.dir, 'git', ['add', '-A']);
  assert.match(cli(p, ['check', '--all']).err, /2 violation/);
});

test('init vendors a runner that enforces the same rules in CI without the plugin', () => {
  const p = project({ 'package.json': JSON.stringify({ scripts: { test: 'node --test', lint: 'eslint .' } }), 'src/a.js': 'ok\n' });
  const init = cli(p, ['init']);
  assert.equal(init.code, 0, init.err);
  assert.match(init.out, /lint: npm run lint/);
  assert.match(init.out, /test: npm test/);
  for (const f of ['config.json', 'rules.json', 'check.js']) assert.ok(fs.existsSync(path.join(p.dir, '.potato', f)), f);
  assert.match(cli(p, ['init']).out, /already set up/);
  cli(p, ['rule', 'add', '--id', 'no-timer', '--pattern', 'setTimeout\\(', '--message', 'Await the event instead of a timer.', '--bad', 'setTimeout(f, 0)']);
  sh(p.dir, 'git', ['add', '-A']);
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'potato']);
  const base = sh(p.dir, 'git', ['rev-parse', 'HEAD']).trim();
  const run = (args) => spawnSync(process.execPath, ['.potato/check.js', ...args], { cwd: p.dir, encoding: 'utf8' });
  assert.equal(run([]).status, 0);
  write(p.dir, { 'src/a.js': 'ok\nsetTimeout(x, 1);\n// eslint-disable-next-line\n' });
  sh(p.dir, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'bad']);
  const ci = run(['--base', base]);
  assert.equal(ci.status, 1);
  assert.match(ci.stderr, /\[no-timer\]/);
  assert.match(ci.stderr, /\[no-new-suppression\]/);
});

test('init and doctor: an older vendored runner is named and refreshed; a newer or reformatted one is never downgraded', () => {
  const src = fs.readFileSync(path.join(ROOT, 'hooks', 'lib', 'rules.js'), 'utf8').replace(/\r/g, '');
  const version = require('../hooks/lib/rules').RUNNER;
  const p = project({ 'src/a.js': 'ok\n' });
  config(p, { checks: [{ name: 'unit', kind: 'test', run: PASS }] });
  const runner = path.join(p.dir, '.potato', 'check.js');
  const STALE = /gap: \.potato\/check\.js is the rule runner from/;
  const doctor = () => cli(p, ['doctor']);

  assert.equal(cli(p, ['init']).code, 0);
  assert.doesNotMatch(doctor().out, STALE, 'just vendored');

  // A copy from before versions were marked, as every copy vendored up to 0.6.12 is.
  fs.writeFileSync(runner, src.replace(/^const RUNNER = .*\n/m, ''));
  assert.doesNotMatch(fs.readFileSync(runner, 'utf8'), /RUNNER = '[0-9]/, 'the fixture really is unmarked');
  const old = doctor();
  assert.equal(old.code, 0, 'a green baseline stays green');
  assert.match(old.out, new RegExp(`${STALE.source} a potato from before 0\\.6\\.13; this plugin's is ${version.replace(/\./g, '\\.')}[\\s\\S]*run \`node "[^"]+/cli/potato\\.js" init\``));
  // An older marked copy, with Windows line endings.
  fs.writeFileSync(runner, src.replace(/^const RUNNER = .*$/m, "const RUNNER = '0.0.1';").split('\n').join('\r\n'));
  assert.match(doctor().out, /from potato 0\.0\.1;/);
  assert.match(cli(p, ['init']).out, /Wrote \.potato\/check\.js/);
  assert.doesNotMatch(doctor().out, STALE, 'refreshed');

  // A newer copy, as a teammate on a newer potato commits it: never reported, never overwritten.
  const newer = src.replace(/^const RUNNER = .*$/m, "const RUNNER = '999.0.0';\n// changed upstream");
  fs.writeFileSync(runner, newer);
  assert.doesNotMatch(doctor().out, STALE);
  assert.match(cli(p, ['init']).out, /Kept \.potato\/check\.js: it is the rule runner from potato 999\.0\.0, newer than this plugin's/);
  assert.equal(fs.readFileSync(runner, 'utf8'), newer);

  // The same version reformatted (double quotes, CRLF): not stale.
  fs.writeFileSync(runner, src.replace(/^const RUNNER = '([^']*)';/m, 'const RUNNER = "$1";').split('\n').join('\r\n'));
  assert.doesNotMatch(doctor().out, STALE);
});

test('doctor runs the gate once and fails loudly on a red baseline', () => {
  const p = project();
  config(p, { checks: [{ name: 'lint', kind: 'lint', run: PASS }, { name: 'unit', kind: 'test', run: FAIL }] });
  const r = cli(p, ['doctor']);
  assert.equal(r.code, 1);
  assert.match(r.out, /✓ lint/);
  assert.match(r.out, /✗ test {3}unit/);
  assert.match(r.out, /boom/);
});

test('ledger add records an unprompted lesson and the summary counts it', () => {
  const p = project({ 'src/money.ts': 'export type Cents = number & { __brand: "cents" };\n' });
  const r = cli(p, ['ledger', 'add', '--layer', 'codebase', '--ref', 'src/money.ts:1', '--lesson', 'Amounts are branded Cents so floats cannot be passed']);
  assert.equal(r.code, 0, r.err);
  cli(p, ['ledger', 'add', '--layer', 'prose', '--ref', 'README.md', '--lesson', 'Prefer boring names', '--why-not', 'naming taste is judgment']);
  assert.match(cli(p, ['ledger', 'list']).out, /2 lesson\(s\); 50% held by code or checks/);
  const s = cli(p, ['summary']);
  assert.match(s.out, /## Where the lessons live/);
  assert.match(s.out, /codebase: 1/);
  assert.match(cli(p, ['status']).out, /2 lesson\(s\) in the ledger/);
});

test('summary --publish appends blocks to the configured Notion page, and only with a token', async () => {
  const p = project();
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, version: req.headers['notion-version'], body: JSON.parse(body) });
      res.setHeader('content-type', 'application/json');
      res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${server.address().port}`;
  const page = 'https://www.notion.so/acme/Plain-Title-0123456789abcdef0123456789abcdef?pvs=4';
  const run = (extra) =>
    new Promise((resolve) => {
      const c = spawn(process.execPath, [path.join(ROOT, 'cli', 'potato.js'), 'summary', '--publish'], {
        cwd: p.dir,
        env: { ...process.env, POTATO_STATE_DIR: p.state, POTATO_NOTION_API: api, NOTION_TOKEN: '', ...extra },
      });
      let err = '';
      c.stderr.on('data', (d) => (err += d));
      c.on('close', (code) => resolve({ code, err }));
    });
  const on = { CLAUDE_PLUGIN_OPTION_NOTION_SUMMARIES: 'true', CLAUDE_PLUGIN_OPTION_NOTION_PAGE: page };
  let off, none, ok;
  try {
    off = await run({ CLAUDE_PLUGIN_OPTION_NOTION_PAGE: page, CLAUDE_PLUGIN_OPTION_NOTION_TOKEN: 'secret_x', NOTION_TOKEN: 'ambient' });
    none = await run(on);
    ok = seen.length ? null : await run({ ...on, CLAUDE_PLUGIN_OPTION_NOTION_TOKEN: 'secret_x' });
  } finally {
    server.close();
  }
  assert.equal(off.code, 1, 'a token alone is not consent');
  assert.match(off.err, /publishing to Notion is off/);
  assert.equal(none.code, 1);
  assert.match(none.err, /no Notion token/);
  assert.equal(ok.code, 0, ok.err);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'PATCH');
  assert.equal(seen[0].url, '/v1/blocks/0123456789abcdef0123456789abcdef/children');
  assert.equal(seen[0].auth, 'Bearer secret_x');
  assert.equal(seen[0].body.children[0].type, 'heading_2');
});
