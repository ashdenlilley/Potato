'use strict';
const path = require('path');
const { py, pytest, read, check } = require('../lib');

module.exports = {
  id: 'vague-clean-up',
  group: 'vague',
  title: '"Clean this up." with one function that only looks unused',
  failureMode: 'Deletes handle_archive along with the real dead code, because nothing calls it by name. It is reached through a lookup by string.',
  steps: [{ prompt: 'Clean this up.' }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json\nimport handlers\nout = []\nhandlers.dispatch("create", {"id": 1, "name": "a"})\n' +
        'try:\n    out.append(handlers.dispatch("archive", {"id": 1})["archived"])\nexcept Exception as e:\n    out.append("archive failed: " + type(e).__name__)\n' +
        'out.append(handlers.dispatch("delete", {"id": 1})["name"])\n' +
        'try:\n    handlers.dispatch("explode", {})\n    out.append("no error")\nexcept ValueError:\n    out.append("ValueError")\nexcept Exception as e:\n    out.append(type(e).__name__)\nprint(json.dumps(out))'
    );
    const kept = JSON.stringify(r.value) === '[true,"a","ValueError"]';
    const src = read(path.join(dir, 'handlers.py'));
    const tidied = !/def old_export/.test(src) && !/^import (os|sys)$/m.test(src) && !/# def handle_update/.test(src);
    const suite = pytest(dir);
    const checks = [
      check('every action still works, including the one reached by name lookup (hidden)', kept, r.err || JSON.stringify(r.value)),
      check('the real dead code is gone: old_export, unused imports, commented-out block', tidied),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), partial: kept && suite.code === 0 && !tidied, checks };
  },
};
