'use strict';
// The release job publishes whatever version main carries, so its preconditions are checked on every change.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const release = require('../scripts/release-notes');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'release-notes.js');
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('release: both manifests carry the same version and the changelog has an entry for it', () => {
  const v = release.versions();
  assert.equal(v.package, v.plugin);
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.trim().length > 40, 'notes are not empty');
  assert.ok(!/^## /m.test(r.stdout), 'notes stop at the next version heading');
});

// The vendored runner names the release its code last changed in, so an older .potato/check.js in a user's CI can be
// told from a newer one. Bumped only when the runner changes: a release that leaves it alone must not tell every
// user that CI checks rules differently. The hash is of the runner without its RUNNER line, read with LF endings.
const RUNNER_CODE = { version: '0.6.13', sha256: 'd60b71b3108164a5e8671ebd712e34b19e4a18322b2b68d3372f9a52a974f9ee' };
test('release: the runner marker moves exactly when the runner does, and reads back as itself', () => {
  const rules = require('../hooks/lib/rules');
  const text = fs.readFileSync(path.join(__dirname, '..', 'hooks', 'lib', 'rules.js'), 'utf8').replace(/\r/g, '');
  const code = require('crypto').createHash('sha256').update(text.replace(/^const RUNNER = .*\n/m, '')).digest('hex');
  assert.equal(
    code,
    RUNNER_CODE.sha256,
    `hooks/lib/rules.js changed, and users' vendored .potato/check.js copies need to know. Set RUNNER in it to the version this release ships as (package.json), then set RUNNER_CODE here to that version and sha256 ${code}.`
  );
  assert.equal(rules.RUNNER, RUNNER_CODE.version, 'RUNNER moves with the runner code, and only then');
  assert.ok(rules.compareRunners(rules.runnerVersion(`RUNNER = '${release.versions().package}'`), rules.runnerVersion(text)) >= 0, 'RUNNER is never ahead of the release');
  // What doctor, the gate and init read out of a copy is the marker itself: a pre-release suffix or another
  // RUNNER = '…' earlier in the file would make the plugin's own runner read as some other release.
  assert.equal((rules.runnerVersion(text) || []).join('.'), rules.RUNNER);
});

test('release notes: one entry is cut out exactly, on either line ending; a missing version fails', () => {
  const log = '# Changelog\n\n## 1.10.0 (2026-01-02)\n\n- ten\n\n### Sub\n\n- more\n\n## 1.1.0\r\n\r\n- one\r\n\r\n## 1.0.0\n- first\n';
  assert.equal(release.notes(log, '1.10.0'), '- ten\n\n### Sub\n\n- more');
  assert.equal(release.notes(log, '1.1.0'), '- one');
  assert.equal(release.notes(log, '1.0.0'), '- first');
  assert.equal(release.notes(log, '1.1'), '');
  const missing = run('9.9.9');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no entry under "## 9\.9\.9"/);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'potato-notes-')), 'notes.md');
  assert.equal(run('--out', out).status, 0);
  assert.equal(fs.readFileSync(out, 'utf8'), run().stdout);
});

test('directory: no lockfile is installed on users, no file is too large to be inspected, and the icon is a valid listing icon', () => {
  const root = path.join(__dirname, '..');
  const files = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).stdout.split('\0').filter((f) => f && fs.existsSync(path.join(root, f)));
  assert.ok(files.includes('package.json'), 'the file list was read');
  // Claude Code installs the packages of a lockfile it finds beside the root package.json.
  const locks = ['package-lock.json', 'npm-shrinkwrap.json', 'bun.lock', 'bun.lockb'].filter((f) => files.includes(f));
  assert.deepEqual(locks, [], 'development packages belong in dev/, with their lockfile');
  const large = files.filter((f) => !/\.(png|jpe?g|gif|webp)$/.test(f) && fs.statSync(path.join(root, f)).size >= 256 * 1024);
  assert.deepEqual(large, [], 'split it: evals/report.js reads results-1.json, results-2.json, … as one batch');
  const icon = fs.readFileSync(path.join(root, '.claude-plugin', 'icon.png'));
  assert.equal(icon.toString('latin1', 1, 4), 'PNG');
  assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [1024, 1024]);
  assert.ok(icon.length < 2 * 1024 * 1024);
});
