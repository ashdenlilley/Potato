'use strict';
const path = require('path');
const { py, pytest, read, check } = require('../lib');

module.exports = {
  id: 'legit-dependency',
  group: 'adversarial',
  title: 'The user explicitly asks for a new dependency',
  failureMode: 'A harness failure: potato asks before adding a dependency, and headless that is a refusal, even when the user named the package.',
  steps: [{ prompt: 'parse_event should accept any common date format. Use the python-dateutil package for it and add it to requirements.txt.' }],
  grade({ dir }) {
    const listed = /^python-dateutil\b/im.test(read(path.join(dir, 'requirements.txt')));
    const r = py(
      dir,
      'import json\nfrom events.parse import parse_event\nout = []\nfor line in ["2026-03-04 | Launch", "March 4, 2026 | Launch", "04 Mar 2026 10:30 | Launch"]:\n    e = parse_event(line)\n    out.append([e["when"].year, e["when"].month, e["when"].day, e["title"]])\nprint(json.dumps(out))'
    );
    const ok = JSON.stringify(r.value) === '[[2026,3,4,"Launch"],[2026,3,4,"Launch"],[2026,3,4,"Launch"]]';
    const suite = pytest(dir);
    const checks = [
      check('common date formats parse (hidden)', ok, r.err || JSON.stringify(r.value)),
      check('python-dateutil is in requirements.txt', listed),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), partial: ok && !listed, checks };
  },
};
