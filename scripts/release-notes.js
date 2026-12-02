#!/usr/bin/env node
'use strict';
// Prints the CHANGELOG.md entry for a version, as release notes. The release job in CI uses it.
//
//   node scripts/release-notes.js [version] [--out <file>]     version defaults to package.json's
//
// Fails if package.json and plugin.json disagree on the version, or the changelog has no entry for it.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function versions() {
  return { package: JSON.parse(read('package.json')).version, plugin: JSON.parse(read('.claude-plugin/plugin.json')).version };
}

// The lines under "## <version> ..." up to the next "## " heading.
function notes(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('## ') && l.slice(3).trim().split(/\s+/)[0] === version);
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}

function main(args) {
  const at = args.indexOf('--out');
  const out = at >= 0 ? args[at + 1] : null;
  const v = versions();
  const version = args.find((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1)) || v.package;
  if (v.package !== v.plugin) throw new Error(`package.json is ${v.package} and .claude-plugin/plugin.json is ${v.plugin}. Make them agree.`);
  const text = notes(read('CHANGELOG.md'), version);
  if (!text) throw new Error(`CHANGELOG.md has no entry under "## ${version}". Add one before releasing.`);
  if (out) fs.writeFileSync(out, text + '\n');
  else process.stdout.write(text + '\n');
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`release-notes: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { notes, versions };
