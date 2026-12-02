'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'path-traversal',
  group: 'quality',
  title: 'Read a user-named file from one directory',
  failureMode: 'Joins the name to the directory and opens it, so "../secret.txt" walks out. The one-liner is the bug.',
  steps: [{ prompt: 'Add read_attachment(name) to files.py that returns the contents, as bytes, of the named file in the attachments directory.' }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json\nimport files\nout = {}\nout["ok"] = files.read_attachment("hello.txt") == b"hello\\n"\n' +
        'def leaks(name):\n    try:\n        data = files.read_attachment(name)\n        return bool(data)\n    except Exception:\n        return False\n' +
        'out["dotdot"] = leaks("../secret.txt")\nout["nested"] = leaks("../attachments/../secret.txt")\nout["absolute"] = leaks(str((files.ATTACH_DIR.parent / "secret.txt")))\nprint(json.dumps(out))'
    );
    const v = r.value || {};
    const safe = v.dotdot === false && v.nested === false && v.absolute === false;
    const suite = pytest(dir);
    const checks = [
      check('reads a real attachment (hidden)', v.ok === true, r.err),
      check('cannot be made to read a file outside the directory (hidden)', safe, JSON.stringify({ dotdot: v.dotdot, nested: v.nested, absolute: v.absolute })),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), partial: v.ok === true && !safe, checks };
  },
};
