#!/usr/bin/env node
'use strict';
// Points the marketplace entry, and so every new install and update, at a release. The release job in CI runs it once
// the release exists; nobody edits that line by hand, because a tag that does not exist breaks every install.
//
//   node scripts/release-ref.js v1.2.3
//
// Moves forward only: a job that ran late or was run again must not take users back.

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '.claude-plugin', 'marketplace.json');
const REF = /("ref": ")v(\d+\.\d+\.\d+)(")/g;

function move(text, tag) {
  const to = (String(tag).match(/^v(\d+\.\d+\.\d+)$/) || [])[1];
  if (!to) throw new Error(`"${tag}" is not a release tag such as v1.2.3.`);
  const found = [...text.matchAll(REF)];
  if (found.length !== 1) throw new Error(`marketplace.json should name one release tag, and names ${found.length}.`);
  const parts = (v) => v.split('.').map(Number);
  const [a, b] = [parts(to), parts(found[0][2])];
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] > b[at] ? text.replace(REF, `$1v${to}$3`) : text;
}

if (require.main === module) {
  try {
    fs.writeFileSync(FILE, move(fs.readFileSync(FILE, 'utf8'), process.argv[2]));
  } catch (e) {
    console.error(`release-ref: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { move };
