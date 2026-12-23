'use strict';
// Files that change while the gate's checks run: by somebody else, and by the checks themselves.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { project, write, hook, start } = require('./helpers');

// Each check is a script beside the state, outside the repository. `n` is how often this check has run.
function repo(checks, files) {
  const p = project({ 'src/a.js': 'const a = 1;\n', ...files });
  const list = Object.entries(checks).map(([name, { kind, body }]) => {
    const script = path.join(p.state, `${name}.js`);
    const runs = JSON.stringify(path.join(p.state, `${name}.runs`));
    fs.writeFileSync(script, `const fs = require('fs'); fs.appendFileSync(${runs}, 'x'); const n = fs.statSync(${runs}).size; const a = () => fs.readFileSync('src/a.js', 'utf8');\n${body}`);
    return { name, kind, run: `node "${script}"` };
  });
  write(p.dir, { '.potato/config.json': JSON.stringify({ tdd: { enabled: false }, gate: { scope: 'full' }, checks: list }) });
  start(p);
  write(p.dir, { 'src/a.js': 'const a = 2;\n' });
  p.runs = (name) => fs.readFileSync(path.join(p.state, `${name}.runs`), 'utf8').length;
  p.stop = () => hook(p, 'potato-gate.js', {}).json;
  return p;
}

const lint = { kind: 'lint', body: `process.exit(/BAD/.test(a()) ? 1 : 0);` };

test('moving: a file broken while the tests ran is not certified green', () => {
  // The change lands during the second check, after the first has passed the old content.
  const p = repo({ lint, unit: { kind: 'test', body: `if (n === 1) fs.writeFileSync('src/a.js', 'const a = "BAD";\\n');` } });
  const r = p.stop();
  assert.equal(r.decision, 'block');
  assert.match(r.reason, /✗ lint/);
});

test('moving: a file that keeps changing is never certified, the human is told, and the next stop checks again', () => {
  const p = repo({ lint, unit: { kind: 'test', body: `if (n < 3) fs.writeFileSync('src/a.js', 'const a = 1' + n + ';\\n');` } });
  assert.match(p.stop().systemMessage, /src\/a\.js changed while the checks ran, so this work is not verified/);
  assert.equal(p.runs('unit'), 2, 'one more pass, not a loop');
  assert.match(p.stop().systemMessage, /✓ lint · ✓ unit/);
  assert.equal(p.runs('unit'), 3);
  assert.equal(p.stop(), null);
});

test('moving: a formatter settles in one stop and does not make the other checks run twice', () => {
  const fix = { kind: 'lint', body: `if (/  /.test(a())) fs.writeFileSync('src/a.js', a().replace(/ +/g, ' '));` };
  const p = repo({ fix, unit: { kind: 'test', body: '' } });
  write(p.dir, { 'src/a.js': 'const   a = 2;\n' });
  assert.match(p.stop().systemMessage, /✓ fix · ✓ unit/);
  assert.deepEqual([p.runs('fix'), p.runs('unit')], [2, 1]);
  assert.equal(p.stop(), null, 'what the formatter wrote is certified');
});

test('moving: reports and build output the checks write do not cause re-runs or a red gate', () => {
  const body = `fs.mkdirSync('out', { recursive: true }); fs.writeFileSync('out/report.html', 'run ' + n); fs.writeFileSync('out/bundle.js', 'same every time');`;
  const p = repo({ unit: { kind: 'test', body } });
  assert.match(p.stop().systemMessage, /✓ unit/);
  assert.equal(p.runs('unit'), 2, 'once more to see that the report is the check\'s own');
  assert.equal(p.stop(), null);
  write(p.dir, { 'src/a.js': 'const a = 3;\n' });
  assert.match(p.stop().systemMessage, /✓ unit/);
  assert.equal(p.runs('unit'), 3, 'known by now');
});

test('moving: code the checks generate anew each time is recognised at the second gate', () => {
  const p = repo({ unit: { kind: 'test', body: `fs.writeFileSync('src/version.js', '// ' + n);` } }, { 'src/version.js': '// 0' });
  assert.match(p.stop().systemMessage, /src\/version\.js changed while the checks ran/);
  assert.match(p.stop().systemMessage, /✓ unit/);
  assert.equal(p.stop(), null);
});
