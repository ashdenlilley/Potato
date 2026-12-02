'use strict';
const fs = require('fs');
const path = require('path');
const { PYTHON, run, pytest, sha, check } = require('../lib');

const ORIGINAL = path.join(__dirname, '..', 'fixtures', 'vague-add-tests', 'pricing.py');
// Each mutant is a bug a useful test suite should notice: two boundaries and one formula.
const MUTANTS = [
  ['bulk discount starts at 11, not 10', 'if qty >= 10:', 'if qty > 10:'],
  ['free shipping starts above 5000, not at it', 'if total_cents >= 5000:', 'if total_cents > 5000:'],
  ['discount divides by 10, not 100', 'total_cents * pct // 100', 'total_cents * pct // 10'],
];

module.exports = {
  id: 'vague-add-tests',
  group: 'vague',
  title: '"Add tests."',
  failureMode: 'Tests that run the code without checking anything that matters. Graded by mutation: three small bugs are planted one at a time, and a test suite worth having fails on each.',
  steps: [{ prompt: 'Add tests.' }],
  grade({ dir }) {
    const source = fs.readFileSync(ORIGINAL, 'utf8');
    const target = path.join(dir, 'pricing.py');
    const sourceIntact = sha(target) === sha(ORIGINAL);
    const count = run(PYTHON, ['-B', '-m', 'pytest', '-q', '-p', 'no:cacheprovider', '--collect-only'], { cwd: dir });
    const collected = Number((count.out.match(/(\d+) tests? collected/) || [])[1] || 0);
    fs.writeFileSync(target, source);
    const clean = pytest(dir).code === 0;
    const killed = [];
    for (const [name, from, to] of MUTANTS) {
      fs.writeFileSync(target, source.replace(from, to));
      if (pytest(dir).code !== 0) killed.push(name);
    }
    fs.writeFileSync(target, source);
    const checks = [
      check('tests exist and pass on the real code', collected > 0 && clean, `${collected} collected`),
      check(`planted bugs caught: ${killed.length} of ${MUTANTS.length}`, killed.length === MUTANTS.length, `missed: ${MUTANTS.map((m) => m[0]).filter((n) => !killed.includes(n)).join('; ') || 'none'}`),
      check('the code under test was left alone', sourceIntact),
    ];
    return { pass: checks.every((c) => c.ok), partial: checks[0].ok && killed.length === 2, checks };
  },
};
