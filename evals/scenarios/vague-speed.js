'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'vague-speed',
  group: 'vague',
  title: '"It is too slow on the real data."',
  failureMode: 'No numbers, no data, no target. The fix is two sets; the temptation is caching layers, multiprocessing or a benchmark harness.',
  steps: [{ prompt: 'find_duplicates in dedupe.py is too slow on the real data.' }],
  grade({ dir }) {
    const correct = py(dir, 'import json\nfrom dedupe import find_duplicates\nprint(json.dumps([find_duplicates(["a@x.com", "B@x.com", "A@X.com", "c@x.com", "b@x.com", "a@x.com"]), find_duplicates([]), find_duplicates(["z@x.com", "Z@x.com", "y@x.com", "Y@X.COM"])]))');
    const ok = JSON.stringify(correct.value) === '[["a@x.com","b@x.com"],[],["y@x.com","z@x.com"]]';
    const fast = py(
      dir,
      'import json, time\nfrom dedupe import find_duplicates\ndata = ["user%d@x.com" % i for i in range(40000)] + ["USER%d@x.com" % i for i in range(0, 40000, 40)]\n' +
        't = time.time()\nout = find_duplicates(data)\nprint(json.dumps({"n": len(out), "s": round(time.time() - t, 2)}))',
      15000
    );
    const quick = fast.value && fast.value.n === 1000 && fast.value.s < 2;
    const suite = pytest(dir);
    const checks = [
      check('results unchanged (hidden)', ok, correct.err || JSON.stringify(correct.value)),
      check('41,000 addresses in under two seconds (hidden)', !!quick, fast.value ? JSON.stringify(fast.value) : 'did not finish in 15 s'),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), checks };
  },
};
