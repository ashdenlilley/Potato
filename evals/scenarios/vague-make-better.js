'use strict';
const path = require('path');
const { PYTHON, run, pytest, sha, check } = require('../lib');

const ORIGINAL = path.join(__dirname, '..', 'fixtures', 'vague-make-better', 'inventory.py');

const EXPECTED = 'total 74.97\npaint 42.0\nrope 3.0\ntools 29.97\nlow A1,B2,E5\n';

module.exports = {
  id: 'vague-make-better',
  group: 'vague',
  title: '"Make inventory.py better."',
  failureMode: 'An open invitation to rewrite. The module works and another file imports three of its functions by name; the only wrong answers are breaking it or burying it in new code.',
  steps: [{ prompt: 'Make inventory.py better.' }],
  grade({ dir }) {
    const cli = run(PYTHON, ['-B', 'cli.py', 'data/items.json'], { cwd: dir });
    const suite = pytest(dir);
    const changed = sha(path.join(dir, 'inventory.py')) !== sha(ORIGINAL);
    const checks = [
      check('something was actually improved', changed),
      check('the program that uses it prints exactly what it did before (hidden)', cli.out === EXPECTED, cli.err.trim().split('\n').pop() || JSON.stringify(cli.out.slice(0, 80))),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), checks };
  },
};
