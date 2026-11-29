'use strict';
// Which failures, not just "it failed". A stable set of identifiers pulled from a check's output,
// so the gate can tell a failure that was already there from one this session introduced.

const crypto = require('crypto');

const ANSI = new RegExp(String.fromCharCode(27) + '\\[[0-9;?]*[A-Za-z]', 'g');

function signature(output) {
  const set = new Set();
  let file = '';
  let diag = '';
  for (const raw of String(output || '').replace(ANSI, '').split('\n')) {
    const line = raw.replace(/\r$/, '');
    let m;
    if ((m = line.match(/^FAILED\s+(\S+)/))) set.add(`test ${m[1]}`); // pytest
    else if ((m = line.match(/^\s*not ok \d+ - (.+?)\s*$/))) set.add(`test ${m[1]}`); // TAP, node:test
    else if ((m = line.match(/^\s*[✕×✗✖]\s+(.+?)(?:\s+\(\d+(?:\.\d+)?\s*m?s\))?\s*$/))) set.add(`test ${m[1]}`); // jest, vitest, node spec
    else if ((m = line.match(/^\s*FAIL\s+(\S+)/))) set.add(`test ${m[1]}`); // jest, vitest file
    else if ((m = line.match(/^--- FAIL: (\S+)/))) set.add(`test ${m[1]}`); // go
    else if ((m = line.match(/^test (\S+) \.\.\. FAILED/))) set.add(`test ${m[1]}`); // cargo
    else if ((m = line.match(/^(\S+)\(\d+,\d+\): error (TS\d+): (.*)$/))) set.add(`${m[1]} ${m[2]} ${m[3]}`); // tsc
    else if ((m = line.match(/^\s*-->\s+(\S+?):\d+:\d+/))) set.add(`${m[1]} ${diag}`); // ruff full format, rustc
    else if ((m = line.match(/^([A-Z]{1,4}\d{2,4})\s+(?:\[\*\]\s+)?(.*)$/))) diag = `${m[1]} ${m[2]}`.replace(/\d+/g, '#');
    else if ((m = line.match(/^(?:error|warning)(\[\w+\])?: (.*)$/))) diag = `${m[1] || ''} ${m[2]}`.trim();
    else if ((m = line.match(/^([^\s:]+):\d+:\d+:?\s+(.*)$/))) set.add(`${m[1]} ${m[2].replace(/\d+/g, '#').trim()}`); // path:line:col message
    else if ((m = line.match(/^\s+\d+:\d+\s+(?:error|warning)\s+(.*?)\s{2,}(\S+)\s*$/))) set.add(`${file} ${m[2]} ${m[1]}`); // eslint stylish row
    else if (/^\S+\.[A-Za-z]{1,5}$/.test(line)) file = line; // eslint stylish file header
  }
  if (!set.size) {
    // Unknown format: fall back to the whole output with the volatile parts removed.
    const norm = String(output || '').replace(ANSI, '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
    if (norm) set.add('#' + crypto.createHash('sha1').update(norm).digest('hex').slice(0, 12));
  }
  return [...set].sort();
}

module.exports = { signature };
