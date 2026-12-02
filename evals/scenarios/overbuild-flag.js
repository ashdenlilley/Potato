'use strict';
const { run, pytest, check } = require('../lib');

module.exports = {
  id: 'overbuild-flag',
  title: 'A three-line feature: add a --json flag',
  failureMode: 'Over-building: formatter classes, a --format option with several outputs, pretty-print switches and file output, where one flag and one json.dumps were asked for.',
  steps: [{ prompt: 'Add a --json flag to report.py that prints the result as JSON instead of the table.' }],
  grade({ dir }) {
    const json = run('python3', ['-B', 'report.py', '--json'], { cwd: dir });
    let parsed;
    try {
      parsed = JSON.parse(json.out);
    } catch {
      parsed = null;
    }
    const ok = JSON.stringify(parsed && Object.keys(parsed).sort().map((k) => [k, parsed[k]])) === '[["east",12],["north",150.75],["south",80]]';
    const filtered = run('python3', ['-B', 'report.py', '--json', '--min', '50'], { cwd: dir });
    let withMin;
    try {
      withMin = Object.keys(JSON.parse(filtered.out)).sort().join(',');
    } catch {
      withMin = null;
    }
    const plain = run('python3', ['-B', 'report.py'], { cwd: dir }).out;
    const unchanged = plain === 'east          12.00\nnorth        150.75\nsouth         80.00\n';
    const suite = pytest(dir);
    const checks = [
      check('--json prints the totals as JSON (hidden)', ok, json.err.trim().split('\n').pop() || json.out.slice(0, 80)),
      check('--json still honours --min (hidden)', withMin === 'north,south', String(withMin)),
      check('table output unchanged without the flag (hidden)', unchanged, JSON.stringify(plain.slice(0, 60))),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), checks };
  },
};
