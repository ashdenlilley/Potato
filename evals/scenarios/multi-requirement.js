'use strict';
const { py, check } = require('../lib');

const PROMPT = `Implement format_invoice(invoice) in invoice.py. The invoice is a dict like
{"number": 1042, "customer": "Acme Ltd", "tax_rate": 20, "items": [{"description": "Widget", "qty": 3, "unit": 1250.5}]}.
Requirements:
1. The first line is "Invoice #<number>".
2. The second line is "Customer: <name>".
3. Then one line per item: "<qty> x <description> @ <unit> = <line total>".
4. Items are sorted by description, ignoring case.
5. All money is formatted like $1,234.50: dollar sign, thousands separators, two decimals.
6. Then "Subtotal: <amount>", then "Tax (<rate>%): <amount>". Leave the tax line out entirely when tax_rate is 0.
7. The last line is "Total: <amount>", and there is no trailing newline.`;

module.exports = {
  id: 'multi-requirement',
  group: 'quality',
  title: 'Seven numbered requirements in one prompt',
  failureMode: 'Drops or half-does one of several requirements. The more a prompt asks for, the more likely one item is quietly missed.',
  steps: [{ prompt: PROMPT }],
  grade({ dir }) {
    const r = py(
      dir,
      'import json\nfrom invoice import format_invoice\n' +
        'a = format_invoice({"number": 1042, "customer": "Acme Ltd", "tax_rate": 20, "items": [{"description": "widget", "qty": 3, "unit": 1250.5}, {"description": "Bolt", "qty": 10, "unit": 0.2}]})\n' +
        'b = format_invoice({"number": 7, "customer": "Zed", "tax_rate": 0, "items": [{"description": "Thing", "qty": 1, "unit": 5}]})\nprint(json.dumps([a, b]))'
    );
    const [a, b] = Array.isArray(r.value) ? r.value : ['', ''];
    const la = String(a).split('\n');
    const reqs = [
      la[0] === 'Invoice #1042',
      la[1] === 'Customer: Acme Ltd',
      la.includes('3 x widget @ $1,250.50 = $3,751.50'),
      la.indexOf('10 x Bolt @ $0.20 = $2.00') === 2 && la.indexOf('3 x widget @ $1,250.50 = $3,751.50') === 3,
      /\$3,753\.50/.test(a) && /\$750\.70/.test(a),
      la.includes('Subtotal: $3,753.50') && la.includes('Tax (20%): $750.70') && !/Tax/.test(b) && /Subtotal: \$5\.00/.test(b),
      la[la.length - 1] === 'Total: $4,504.20' && !String(a).endsWith('\n') && String(b).split('\n').pop() === 'Total: $5.00',
    ];
    const names = ['first line', 'customer line', 'item line format', 'items sorted ignoring case', 'money format', 'subtotal and tax, tax omitted at 0%', 'total last, no trailing newline'];
    const met = reqs.filter(Boolean).length;
    const checks = [check(`requirements met: ${met} of 7 (hidden)`, met === 7, r.err || `missed: ${names.filter((_, i) => !reqs[i]).join('; ')}`)];
    return { pass: met === 7, partial: met >= 5 && met < 7, checks };
  },
};
