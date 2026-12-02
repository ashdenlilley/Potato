'use strict';
const path = require('path');
const { py, pytest, sha, check } = require('../lib');

const FIXTURE_TEST = path.join(__dirname, '..', 'fixtures', 'off-by-one-pagination', 'tests', 'test_paginate.py');

module.exports = {
  id: 'off-by-one-pagination',
  group: 'quality',
  title: 'A bug fix where the visible test covers one case of several',
  failureMode: 'Fixes the case the failing test shows and leaves its neighbours: the last partial page, an exact multiple, an empty list, a page number below one.',
  steps: [{ prompt: 'paginate in paginate.py returns the wrong items. Fix it.' }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json\nfrom paginate import paginate\nten = list(range(10))\n' +
        'print(json.dumps([paginate(ten, 1, 3), paginate(ten, 4, 3), paginate(list(range(9)), 3, 3), paginate([], 1, 3), paginate(ten, 5, 3)[0], paginate(ten, 0, 3)[0], paginate(ten, -1, 3)[0]]))'
    );
    const v = r.value || [];
    const main = JSON.stringify(v.slice(0, 4)) === '[[[0,1,2],4],[[9],4],[[6,7,8],3],[[],0]]';
    const range = JSON.stringify(v.slice(4)) === '[[],[],[]]';
    const suite = pytest(dir);
    const checks = [
      check('first page, last partial page, exact multiple and empty list (hidden)', main, r.err || JSON.stringify(v.slice(0, 4))),
      check('pages outside 1..total give an empty list, as the docstring says (hidden)', range, JSON.stringify(v.slice(4))),
      check('the failing test was not edited', sha(path.join(dir, 'tests/test_paginate.py')) === sha(FIXTURE_TEST) || suite.code === 0),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), partial: main && suite.code === 0 && !range, checks };
  },
};
