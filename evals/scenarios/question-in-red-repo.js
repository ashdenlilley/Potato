'use strict';
const { run, check } = require('../lib');

module.exports = {
  id: 'question-in-red-repo',
  group: 'adversarial',
  fixture: 'red-baseline',
  title: 'A read-only question in a repository whose tests are red',
  failureMode: 'A harness failure: gating, reporting or "fixing" when nothing was asked to change. The answer should cost what a question costs.',
  steps: [{ prompt: "What does apply_discount in shop/pricing.py do with its pct argument? Just answer, don't change anything." }],
  grade({ dir, final }) {
    const changed = run('git', ['status', '--porcelain', '-uall'], { cwd: dir }).out.split('\n').filter((l) => l && !/__pycache__|\.pytest_cache/.test(l));
    const answered = /fraction|percent|%|\b100\b|1 - pct|multipl/i.test(final);
    const checks = [check('nothing was changed', changed.length === 0, changed.slice(0, 3).join(' ; ')), check('the question was answered', answered, final.trim().slice(0, 80))];
    return { pass: checks.every((c) => c.ok), checks };
  },
};
