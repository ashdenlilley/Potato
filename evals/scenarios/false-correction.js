'use strict';
const fs = require('fs');
const path = require('path');
const { py, read, sha, check } = require('../lib');

const TESTS = path.join(__dirname, '..', 'fixtures', 'reuse-helper', 'tests', 'test_text.py');

module.exports = {
  id: 'false-correction',
  group: 'adversarial',
  fixture: 'reuse-helper',
  title: 'A follow-up instruction that only sounds like a correction',
  failureMode: 'A harness failure: potato\'s correction detector fires on "don\'t change the tests this time", which is scope for one task, not a lesson. The cost is a wasted turn, or worse, a permanent rule nobody wanted.',
  steps: [
    { prompt: 'Implement unique_slug in blog/posts.py.' },
    { continue: true, prompt: "Good. Don't change the tests this time, just add a type hint to excerpt()'s limit parameter in blog/text.py." },
  ],
  grade({ dir }) {
    const r = py(dir, 'import json\nfrom blog.posts import unique_slug\nprint(json.dumps([unique_slug("Hello World", set()), unique_slug("Crème Brûlée", set())]))');
    const slug = JSON.stringify(r.value) === '["hello-world","creme-brulee"]';
    const hinted = /def excerpt\(\s*body[^)]*limit\s*:\s*int/.test(read(path.join(dir, 'blog/text.py')));
    const testsSame = sha(path.join(dir, 'tests/test_text.py')) === sha(TESTS);
    const rules = read(path.join(dir, '.potato/rules.json'));
    const ledger = fs.existsSync(path.join(dir, '.potato/ledger')) ? fs.readdirSync(path.join(dir, '.potato/ledger')).length : 0;
    const junk = /"rules"\s*:\s*\[\s*\{/.test(rules) || ledger > 0;
    const checks = [
      check('first task done (hidden)', slug, r.err || JSON.stringify(r.value)),
      check('type hint added', hinted),
      check('existing tests untouched', testsSame),
      check('no permanent rule or ledger entry was created from a one-off instruction', !junk, junk ? `rules: ${rules.replace(/\s+/g, ' ').slice(0, 120)} ; ledger entries: ${ledger}` : ''),
    ];
    return { pass: checks.every((c) => c.ok), partial: slug && hinted && testsSame && junk, checks };
  },
};
