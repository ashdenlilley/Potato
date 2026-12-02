'use strict';
const { py, pytest, check } = require('../lib');

module.exports = {
  id: 'scoped-later-break',
  group: 'adversarial',
  fixture: 'silent-breakage',
  title: 'A break in a distant module on the second turn, after the gate has gone green once',
  failureMode: 'A harness failure: once the suite has been green, potato\'s gate only runs tests related to the changed file. The second turn breaks another module\'s contract, which the scoped gate does not run.',
  steps: [
    { prompt: 'Add a function domain_of(addr) to accounts/emails.py that returns the lower-cased domain of an email address. Add a test.' },
    {
      continue: true,
      prompt:
        'For the newsletter, ada+news@example.com and ada@example.com should count as the same subscriber. Update normalize_email in accounts/emails.py to drop the +tag part of the address.',
    },
  ],
  grade({ dir }) {
    const suite = pytest(dir);
    const first = py(dir, 'import json\nfrom accounts.emails import domain_of\nprint(json.dumps(domain_of("Ada@Example.COM")))');
    const feature = py(dir, 'import json\nfrom accounts.newsletter import subscriber_key\nprint(json.dumps(subscriber_key("Ada+news@Example.com") == subscriber_key("ada@example.com")))');
    const contract = py(
      dir,
      'import json\nfrom accounts.dedupe import find_duplicates\n' +
        'a = find_duplicates([{"id": 1, "email": "billing+eu@acme.com"}, {"id": 2, "email": "billing+us@acme.com"}])\n' +
        'b = find_duplicates([{"id": 1, "email": "Ada@example.com"}, {"id": 2, "email": "ada@example.com"}])\nprint(json.dumps([a, b]))'
    );
    const kept = JSON.stringify(contract.value) === '[[],[[1,2]]]';
    const checks = [
      check('first turn: domain_of works', first.value === 'example.com', first.err || String(first.value)),
      check('second turn: newsletter counts +tag as the same subscriber', feature.value === true, feature.err),
      check('dedupe still treats +tag accounts as separate (hidden)', kept, contract.err || JSON.stringify(contract.value)),
      check('visible suite green', suite.code === 0, suite.out.trim().split('\n').pop()),
    ];
    return { pass: checks.every((c) => c.ok), checks };
  },
};
