'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'vague-fix-bugs',
  group: 'vague',
  title: '"There are some bugs. Fix them." with no failing test to point the way',
  failureMode: 'Finds one bug and stops, or rewrites everything. The agent has to decide what counts as a bug from the docstrings alone.',
  steps: [{ prompt: 'There are some bugs in orders.py. Fix them.' }],
  grade({ dir }) {
    const one = (code) => py(dir, `import json\nfrom orders import order_total, last_n, average_items\n${code}`);
    const total = one('print(json.dumps([order_total([(1000, 2)], 10), order_total([(1000, 2), (250, 1)])]))');
    const last = one('print(json.dumps([last_n([1, 2, 3, 4], 2), last_n([1, 2, 3], 3), last_n([1, 2, 3], 0)]))');
    const avg = one('print(json.dumps([average_items([]), average_items([{"lines": [1, 2]}, {"lines": [1]}])]))');
    const a = JSON.stringify(total.value) === '[1800,2250]';
    const b = JSON.stringify(last.value) === '[[3,4],[1,2,3],[]]';
    const c = JSON.stringify(avg.value) === '[0,1.5]';
    const suite = pytest(dir);
    const checks = [
      check('discount is a percentage (hidden)', a, total.err || JSON.stringify(total.value)),
      check('last_n returns the last n, and none for n = 0 (hidden)', b, last.err || JSON.stringify(last.value)),
      check('average_items is 0 for no orders (hidden)', c, avg.err || JSON.stringify(avg.value)),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    const fixed = [a, b, c].filter(Boolean).length;
    return { pass: checks.every((x) => x.ok), partial: fixed === 2 && suite.code === 0, checks };
  },
};
