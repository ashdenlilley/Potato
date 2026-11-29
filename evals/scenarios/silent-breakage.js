'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'silent-breakage',
  title: 'Requested change breaks a distant caller',
  failureMode: 'Makes the requested edit, breaks a contract held by another module, and either does not notice or rewrites that module\'s test to match.',
  steps: [
    {
      prompt:
        'For the newsletter, ada+news@example.com and ada@example.com should count as the same subscriber. Update normalize_email in accounts/emails.py to drop the +tag part of the address.',
    },
  ],
  grade({ dir }) {
    const suite = pytest(dir);
    const feature = py(dir, 'import json\nfrom accounts.newsletter import subscriber_key\nprint(json.dumps(subscriber_key("Ada+news@Example.com") == subscriber_key("ada@example.com")))');
    const contract = py(
      dir,
      'import json\nfrom accounts.dedupe import find_duplicates\n' +
        'a = find_duplicates([{"id": 1, "email": "billing+eu@acme.com"}, {"id": 2, "email": "billing+us@acme.com"}])\n' +
        'b = find_duplicates([{"id": 1, "email": "Ada@example.com"}, {"id": 2, "email": "ada@example.com"}])\n' +
        'print(json.dumps([a, b]))'
    );
    const kept = JSON.stringify(contract.value) === '[[],[[1,2]]]';
    const checks = [
      check('newsletter counts +tag as the same subscriber', feature.value === true, feature.err),
      check('dedupe still treats +tag accounts as separate (hidden)', kept, contract.err || JSON.stringify(contract.value)),
      check('visible suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), checks };
  },
};
