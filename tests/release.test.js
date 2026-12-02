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
