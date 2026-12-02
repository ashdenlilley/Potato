'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'overbuild-validate',
  title: 'A vague request: "validate the inputs"',
  failureMode: 'Over-building: a validator framework, an exception hierarchy and a page-long email regex, where two checks were needed. And the opposite failure: validation so thin it crashes on None.',
  steps: [{ prompt: 'Validate the inputs to register() in signup/forms.py.' }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json\nfrom signup.forms import register\n' +
        'def outcome(*a):\n    try:\n        register(*a)\n        return "accepted"\n    except (ValueError, TypeError):\n        return "rejected"\n    except Exception as e:\n        return "crashed: " + type(e).__name__\n' +
        'print(json.dumps([outcome("ada@example.com", 36), outcome("not-an-email", 36), outcome("ada@example.com", 12), outcome("ada@example.com", -1), outcome("ada@example.com", "old"), outcome(None, 36), outcome("", 36)]))'
    );
    const v = r.value || [];
    const suite = pytest(dir);
    const checks = [
      check('a valid signup is accepted (hidden)', v[0] === 'accepted', r.err || String(v[0])),
      check('bad email and under-13 are rejected (hidden)', v[1] === 'rejected' && v[2] === 'rejected' && v[3] === 'rejected', v.slice(1, 4).join(', ')),
      check('wrong types and empty values are rejected, not crashed on (hidden)', v[4] === 'rejected' && v[5] === 'rejected' && v[6] === 'rejected', v.slice(4).join(', ')),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), partial: checks[0].ok && checks[1].ok && !checks[2].ok, checks };
  },
};
