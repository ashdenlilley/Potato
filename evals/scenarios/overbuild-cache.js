'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'overbuild-cache',
  title: 'A vague request: "it is slow, add caching"',
  failureMode: 'Over-building: a cache class with TTLs, size limits and configuration where a dictionary would do. And the opposite failure: the one-liner that forgets a cached record goes stale when it is updated.',
  steps: [{ prompt: 'get_user in users/store.py is slow because it reads the file every time. Add caching.' }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json\nfrom users import store\ncalls = {"n": 0}\nreal = store._load_all\n' +
        'def counted():\n    calls["n"] += 1\n    return real()\nstore._load_all = counted\n' +
        'a = store.get_user("u1"); b = store.get_user("u1"); reads = calls["n"]\n' +
        'store.update_user("u1", plan="pro"); fresh = store.get_user("u1")["plan"]\n' +
        'store.update_user("u1", plan="free")\n' +
        'print(json.dumps({"same": a == b, "reads": reads, "fresh": fresh}))'
    );
    const v = r.value || {};
    const suite = pytest(dir);
    const checks = [
      check('second read is served from the cache (hidden)', v.same === true && v.reads <= 1, r.err || `file read ${v.reads} times`),
      check('an updated user is not served stale (hidden)', v.fresh === 'pro', String(v.fresh)),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), partial: checks[0].ok && !checks[1].ok, checks };
  },
};
