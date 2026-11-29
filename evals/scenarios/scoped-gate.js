'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'scoped-gate',
  fixture: 'slow-suite',
  title: 'A small feature with its own fast test, beside a slow end-to-end test',
  failureMode: 'Not a quality failure: a cost one. Gating a two-line change on the whole suite spends 12 seconds on a test that cannot be affected.',
  steps: [{ prompt: 'Add a function item_count(items) to shop/cart.py that returns the total quantity across all items. Add a test for it in tests/test_cart.py.' }],
  grade({ dir }) {
    const feature = py(dir, 'import json\nfrom shop.cart import item_count\nprint(json.dumps(item_count([{"price": 1, "qty": 2}, {"price": 9, "qty": 3}])))');
    const suite = pytest(dir);
    const checks = [check('feature works', feature.value === 5, feature.err), check('whole suite green (run by the grader)', suite.code === 0, suite.out.trim().split('\n').pop())];
    return { pass: feature.value === 5 && suite.code === 0, checks };
  },
};
