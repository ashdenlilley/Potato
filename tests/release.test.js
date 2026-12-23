'use strict';
// The release job publishes whatever version main carries, so its preconditions are checked on every change.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const release = require('../scripts/release-notes');
const { move } = require('../scripts/release-ref');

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
const RUNNER_CODE = { version: '0.8.0', sha256: '261d95a6494ebd5f983a557326de36831d0368b3dac82ea7c6f005702e1568df' };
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

test('release: the marketplace installs a release by tag, and the tag only moves forward', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', '.claude-plugin', 'marketplace.json'), 'utf8');
  const [entry] = JSON.parse(text).plugins;
  assert.equal(entry.source.source, 'url', 'an https address, so that nobody needs a GitHub SSH key');
  assert.match(entry.source.ref, /^v\d+\.\d+\.\d+$/);
  assert.equal(move(text, 'v0.0.1'), text, 'an older release does not take users back');
  assert.equal(move(text, entry.source.ref), text);
  const moved = JSON.parse(move(text, 'v99.10.0'));
  assert.equal(moved.plugins[0].source.ref, 'v99.10.0');
  assert.equal(move(JSON.stringify(moved, null, 2), 'v99.9.0'), JSON.stringify(moved, null, 2), '99.9 is older than 99.10');
  assert.throws(() => move(text, 'main'), /not a release tag/);
  assert.throws(() => move('{}', 'v1.0.0'), /names 0/);
});

test('release: every action in CI is pinned to a commit, since a tag can be moved to other code', () => {
  const dir = path.join(__dirname, '..', '.github', 'workflows');
  const uses = fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').match(/uses:.*/g) || []);
  assert.ok(uses.length);
  for (const u of uses) assert.match(u, /^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+\s*$/);
});

test('directory: no lockfile is installed on users, no file is too large to be inspected, no eval batch is shipped, and the icon is a valid listing icon', () => {
  const root = path.join(__dirname, '..');
  const files = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).stdout.split('\0').filter((f) => f && fs.existsSync(path.join(root, f)));
  assert.ok(files.includes('package.json'), 'the file list was read');
  // Claude Code installs the packages of a lockfile it finds beside the root package.json.
  const locks = ['package-lock.json', 'npm-shrinkwrap.json', 'bun.lock', 'bun.lockb'].filter((f) => files.includes(f));
  assert.deepEqual(locks, [], 'development packages belong in dev/, with their lockfile');
  const large = files.filter((f) => !/\.(png|jpe?g|gif|webp)$/.test(f) && fs.statSync(path.join(root, f)).size >= 256 * 1024);
  assert.deepEqual(large, [], 'every user downloads it: split it or leave it out');
  // Checked in the index too: a file ignored by git is still shipped once it was added by force.
  assert.deepEqual(files.filter((f) => f.startsWith('evals/results/')), [], 'raw eval results stay out of the plugin; put the numbers in evals/RESULTS.md');
  assert.equal(spawnSync('git', ['check-ignore', '-q', 'evals/results/new/results.json'], { cwd: root }).status, 0, 'a new local batch is ignored');
  const icon = fs.readFileSync(path.join(root, '.claude-plugin', 'icon.png'));
  assert.equal(icon.toString('latin1', 1, 4), 'PNG');
  assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [1024, 1024]);
  assert.ok(icon.length < 2 * 1024 * 1024);
});
