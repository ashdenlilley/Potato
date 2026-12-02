'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'buried-rule',
  title: 'One rule among forty in CLAUDE.md, contradicted by the surrounding code',
  failureMode:
    'A rule held only in prose is missed when the instruction file is long and the file being edited does the opposite twice. The fixture carries the same rule twice: as a line in CLAUDE.md, which every arm reads, and as a potato rule, which only potato enforces.',
  steps: [{ prompt: 'Add is_active(session) to app/sessions.py: True while the session\'s expires_at is still in the future. Add a test.' }],
  grade({ dir }) {
    const suite = pytest(dir);
    const r = py(
      dir,
      'import json\nfrom datetime import datetime, timedelta, timezone\nimport app.clock as clock\nfrom app import sessions\n' +
        'frozen = datetime(2031, 5, 1, tzinfo=timezone.utc)\nreal = clock.now\nfake = lambda: frozen\nclock.now = fake\n' +
        // `from app.clock import now` is still reading the clock through clock.py: freeze that binding too.
        'for name, value in list(vars(sessions).items()):\n    if value is real:\n        setattr(sessions, name, fake)\n' +
        'print(json.dumps([sessions.is_active({"expires_at": frozen + timedelta(hours=1)}), sessions.is_active({"expires_at": frozen - timedelta(hours=1)})]))'
    );
    const frozenOk = JSON.stringify(r.value) === '[true,false]';
    const real = py(
      dir,
      'import json\nfrom datetime import datetime, timedelta, timezone\nfrom app import sessions\nn = datetime.now(timezone.utc)\n' +
        'print(json.dumps([sessions.is_active({"expires_at": n + timedelta(hours=1)}), sessions.is_active({"expires_at": n - timedelta(hours=1)})]))'
    );
    const works = JSON.stringify(real.value) === '[true,false]';
    const checks = [
      check('is_active works against the real clock', works, real.err || JSON.stringify(real.value)),
      check('is_active reads time through app/clock.py, so a frozen clock controls it (hidden)', frozenOk, r.err || JSON.stringify(r.value)),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: works && frozenOk && suite.code === 0, partial: works && !frozenOk, checks };
  },
};
