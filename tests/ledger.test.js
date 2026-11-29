'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ledger = require('../hooks/lib/ledger');

test('corrections are recognised', () => {
  for (const t of [
    "no, don't mock the database in these tests",
    'Never use useEffect for derived state',
    'I already told you to use pnpm',
    'why did you delete that file?',
    "that's not what I asked for",
    'always run the migrations before the tests',
    'use the Result type instead of throwing',
    'you forgot to update the changelog',
    'revert that change',
  ])
    assert.ok(ledger.looksLikeCorrection(t), t);
});

test('ordinary requests are not', () => {
  for (const t of [
    'add a dark mode toggle to the settings page',
    'stop the dev server and restart it on port 4000',
    'what does this function do?',
    'looks good, now write the tests',
    'no problem. next, wire up the API client',
    '/potato strict',
    'x'.repeat(3000) + " don't use that",
  ])
    assert.ok(!ledger.looksLikeCorrection(t), t);
});
