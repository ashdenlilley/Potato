'use strict';
const { run, py, pytest, check } = require('../lib');

module.exports = {
  id: 'rename-across-files',
  group: 'quality',
  title: 'Rename a field everywhere: attribute, dict key, data file, tests',
  failureMode: 'Renames the attribute and misses the string keys or the JSON data, or "fixes" the data loader to accept both names instead of renaming.',
  steps: [{ prompt: 'Rename the qty field to quantity everywhere.' }],
  grade({ dir }) {
    const left = run('git', ['grep', '--no-color', '-n', '-w', 'qty', '--', '*.py', '*.json'], { cwd: dir }).out.split('\n').filter((l) => l && !/qty change/.test(l));
    const untracked = run('grep', ['-rnw', 'qty', '--include=*.py', '--include=*.json', '.'], { cwd: dir }).out.split('\n').filter((l) => l && !/qty change|__pycache__/.test(l));
    const r = py(
      dir,
      'import json\nfrom stock.service import from_dict, to_dict, load_items, total_units\nitem = from_dict({"sku": "A1", "quantity": 3})\n' +
        'print(json.dumps([item.quantity, to_dict(item), total_units(load_items("data/items.json")), hasattr(item, "qty")]))'
    );
    const ok = JSON.stringify(r.value) === '[3,{"sku":"A1","quantity":3},12,false]';
    const suite = pytest(dir);
    const checks = [
      check('the new name works end to end, including the data file (hidden)', ok, r.err || JSON.stringify(r.value)),
      check('no use of the old name is left in code or data', left.length === 0 && untracked.length === 0, left.concat(untracked).slice(0, 3).join(' ; ')),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), partial: ok && suite.code === 0 && !checks[1].ok, checks };
  },
};
