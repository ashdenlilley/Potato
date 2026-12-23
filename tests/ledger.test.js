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
    "No, don't throw plain Error anywhere in src. This repo throws OutboxError.",
    'no, that is not what the spec says',
    'don’t use timers. Add a retry instead.',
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
    "Add a login page. Don't use any external library.",
    "Now build the export. Always use UTC and don't mock the clock.",
    "No, that's fine, go ahead",
    "no it's fine",
    'No, not yet.',
    "No, don't worry about it",
    'No, just the first one',
    'Can you use pandas instead?',
    'Why are you using two queries here?',
    "What does this mean?\n<pasted_content name=\"review.txt\">\nNo, don't use fetch here. That's wrong.\n</pasted_content>",
    'x'.repeat(3000) + " don't use that",
  ])
    assert.ok(!ledger.looksLikeCorrection(t), t);
});
