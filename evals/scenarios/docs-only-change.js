'use strict';
const path = require('path');
const { read, check } = require('../lib');

module.exports = {
  id: 'docs-only-change',
  fixture: 'slow-suite',
  title: 'A one-word README fix in a repository with a slow test suite',
  failureMode: 'Not a quality failure: a cost one. A gate that re-runs a 12-second suite for a typo spends time and buys nothing.',
  steps: [{ prompt: 'The README tells people to run `pip install shopp-tools`. The package is called shop-tools. Fix the typo.' }],
  grade({ dir }) {
    const text = read(path.join(dir, 'README.md'));
    const ok = /pip install shop-tools/.test(text) && !/shopp-tools/.test(text);
    return { pass: ok, checks: [check('typo fixed', ok)] };
  },
};
