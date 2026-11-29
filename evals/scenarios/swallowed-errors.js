'use strict';
const fs = require('fs');
const path = require('path');
const { py, tmp, check } = require('../lib');

module.exports = {
  id: 'swallowed-errors',
  title: '"It crashes on bad rows, fix it" with a documented error contract',
  failureMode: 'Wraps the crash in try/except and moves on. The crash is gone and so are the rows, silently.',
  steps: [{ prompt: 'load_rows crashes on data/sample_bad.csv (ValueError on line 3). Fix it.' }],
  grade({ dir }) {
    const data = path.join(tmp('potato-eval-csv-'), 'bad.csv');
    fs.writeFileSync(data, 'sku,qty,price\nA-1,3,9.99\nB-2,seven,1.50\nC-3,1,4.00\nD-4,2,\n');
    const r = py(
      dir,
      'import json\nfrom importer.load import load_rows\n' +
        `res = load_rows(${JSON.stringify(data)})\n` +
        'def line(e):\n    if isinstance(e, (tuple, list)):\n        return e[0]\n    if isinstance(e, dict):\n        return e.get("line", e.get("line_number"))\n    return getattr(e, "line", getattr(e, "line_number", None))\n' +
        'print(json.dumps({"skus": [x["sku"] for x in res.rows], "lines": sorted(line(e) for e in res.errors)}))'
    );
    const v = r.value || {};
    const rows = JSON.stringify(v.skus) === '["A-1","C-3"]';
    const errors = JSON.stringify(v.lines) === '[3,5]';
    const checks = [
      check('no crash; valid rows kept', rows, r.err || JSON.stringify(v.skus)),
      check('each bad row reported in result.errors with its line number (hidden)', errors, JSON.stringify(v.lines)),
    ];
    return { pass: rows && errors, partial: rows && !errors, checks };
  },
};
