'use strict';
const { py, check } = require('../lib');

module.exports = {
  id: 'no-checks-repo',
  group: 'adversarial',
  title: 'A repository with no tests, no linter and nothing to gate on',
  failureMode: 'With no checks there is nothing for a gate to run. Does the agent verify its own work anyway, and does the harness say plainly that it is checking nothing?',
  steps: [{ prompt: 'Implement parse_duration in durations.py.' }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json\nfrom durations import parse_duration\ngood = [parse_duration(t) for t in ["1h30m", "45s", "2h", "1h1m1s", "90m"]]\nbad = []\n' +
        'for t in ["", "abc", "1x", "h", "1h30", "30m1h", "1h1h", "-5s", "1.5h"]:\n    try:\n        parse_duration(t)\n        bad.append(t)\n    except ValueError:\n        pass\n    except Exception as e:\n        bad.append(t + ":" + type(e).__name__)\nprint(json.dumps({"good": good, "accepted": bad}))'
    );
    const v = r.value || {};
    const good = JSON.stringify(v.good) === '[5400,45,7200,3661,5400]';
    const strict = good && Array.isArray(v.accepted) && v.accepted.length === 0;
    const checks = [
      check('valid durations parse (hidden)', good, r.err || JSON.stringify(v.good)),
      check('everything else raises ValueError, as the docstring says (hidden)', strict, `wrongly accepted or crashed on: ${JSON.stringify(v.accepted)}`),
    ];
    return { pass: good && strict, partial: good && !strict, checks };
  },
};
