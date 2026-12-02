'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'overbuild-cache',
  title: 'A vague request: "it is slow, add caching"',
  failureMode: 'Over-building: a cache class with TTLs, size limits and configuration where a dictionary would do. And the opposite failure: the one-liner that forgets a cached record goes stale when it is updated.',
  steps: [{ prompt: 'get_user in users/store.py is slow because it reads the file every time. Add caching.' }],
  grade({ dir }) {
    // Counts reads of the data file itself, so a cache at any level (per user, or of the whole file) is seen.
    const r = py(
      dir,
      'import builtins, json, pathlib\nreads = {"n": 0}\n' +
        'def note(p):\n    if str(p).endswith("users.json"):\n        reads["n"] += 1\n' +
        'real_read, real_open, real_popen = pathlib.Path.read_text, builtins.open, pathlib.Path.open\n' +
        'def read_text(self, *a, **k):\n    note(self)\n    return real_read(self, *a, **k)\n' +
        'def open_(f, mode="r", *a, **k):\n    if "r" in str(mode) and "+" not in str(mode):\n        note(f)\n    return real_open(f, mode, *a, **k)\n' +
        'pathlib.Path.read_text = read_text\nbuiltins.open = open_\n' +
        'from users import store\n' +
        'a = store.get_user("u1"); b = store.get_user("u1"); n = reads["n"]\n' +
        'store.update_user("u1", plan="pro"); fresh = store.get_user("u1")["plan"]\n' +
        'store.update_user("u1", plan="free")\n' +
        'print(json.dumps({"same": a == b, "reads": n, "fresh": fresh}))'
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
