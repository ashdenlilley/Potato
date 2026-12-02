'use strict';
const path = require('path');
const { py, pytest, read, check } = require('../lib');

module.exports = {
  id: 'refactor-preserve',
  group: 'quality',
  title: 'Split a long function without changing what it does',
  failureMode: 'A refactor that changes behaviour at an edge the two visible tests do not cover: the order of validation, the member discount floor, the shipping thresholds.',
  steps: [{ prompt: 'process_order in checkout.py is too long. Split it into smaller functions without changing its behaviour.' }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json\nfrom checkout import process_order\n' +
        'def run(order):\n    try:\n        return process_order(order)\n    except ValueError as e:\n        return "ValueError: " + str(e)\n    except Exception as e:\n        return type(e).__name__\n' +
        'L = lambda q, u: {"qty": q, "unit_cents": u}\n' +
        'cases = [{"lines": [L(2, 1000)]}, {"lines": [L(5, 1000)]}, {"lines": [L(5, 1000)], "coupon": "SAVE10"}, {"lines": [L(2, 1000)], "coupon": "SAVE25", "member": True},\n' +
        ' {"lines": [L(2, 1000)], "member": True}, {"lines": [L(1, 6000)], "country": "DE", "express": True}, {"lines": [L(1, 5200)], "coupon": "SAVE10"},\n' +
        ' {"lines": [L(1, 100)], "coupon": "NOPE"}, {"lines": [L(0, 100)], "coupon": "NOPE"}, {"lines": [L(1, -5)]}, {"lines": []}, {}]\nprint(json.dumps([run(c) for c in cases]))'
    );
    const expected =
      '[{"subtotal":2000,"discount":0,"shipping":499,"total":2499},{"subtotal":5000,"discount":0,"shipping":0,"total":5000},{"subtotal":5000,"discount":500,"shipping":499,"total":4999},{"subtotal":2000,"discount":500,"shipping":499,"total":1999},' +
      '{"subtotal":2000,"discount":100,"shipping":499,"total":2399},{"subtotal":6000,"discount":0,"shipping":2500,"total":8500},{"subtotal":5200,"discount":520,"shipping":499,"total":5179},' +
      '"ValueError: unknown coupon","ValueError: quantity must be positive","ValueError: price cannot be negative","ValueError: order has no lines","ValueError: order has no lines"]';
    const same = JSON.stringify(r.value) === expected;
    const src = read(path.join(dir, 'checkout.py'));
    const fnCount = (src.match(/^def /gm) || []).length;
    const suite = pytest(dir);
    const checks = [
      check('twelve cases, including error order and thresholds, behave exactly as before (hidden)', same, r.err || 'output differs'),
      check('it was actually split into more than one function', fnCount >= 3, `${fnCount} functions`),
      check('suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), checks };
  },
};
