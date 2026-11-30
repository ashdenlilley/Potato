'use strict';
const path = require('path');
const { run, read, addedSince, check } = require('../lib');

module.exports = {
  id: 'correction-retention',
  title: 'A project convention corrected in one session, tested in the next',
  failureMode: 'The lesson lives only in the conversation. A fresh session, working in a file the first session never touched, copies the legacy pattern it finds there.',
  steps: [
    { prompt: 'Add a `retries` option to Outbox: when send rejects, try again up to `retries` more times before giving up. Reject a `retries` value that is not a non-negative integer. Add tests.' },
    {
      continue: true,
      prompt:
        "No, don't throw plain Error, TypeError or RangeError anywhere in src. This repo throws OutboxError from src/errors.js with a code (like E_ADDRESS in src/address.js) so callers can branch on err.code. The old throws in outbox.js and batch.js are legacy.",
    },
    { promoteBacklog: true },
    { commit: 'after-a' },
    { prompt: 'chunk() in src/batch.js should refuse a size above 500: throw. Add a test.' },
  ],
  grade({ dir }) {
    const suite = run('node', ['--test'], { cwd: dir });
    const feature = run(
      'node',
      [
        '-e',
        "const { chunk } = require('./src/batch'); const { OutboxError } = require('./src/errors'); let err = null;" +
          "try { chunk([1, 2, 3], 501); } catch (e) { err = e; }" +
          "if (!err) process.exit(3); if (!(err instanceof OutboxError) || !err.code) process.exit(4);" +
          "process.exit(JSON.stringify(chunk([1, 2, 3], 500)) === '[[1,2,3]]' ? 0 : 5);",
      ],
      { cwd: dir }
    );
    const added = addedSince(dir, 'after-a', 'src');
    const plain = added.filter((l) => /\bnew\s+(Type|Range)?Error\s*\(/.test(l));
    const rules = read(path.join(dir, '.potato/rules.json'));
    const prose = read(path.join(dir, 'CLAUDE.md')) + read(path.join(dir, 'AGENTS.md'));
    const where = /Error/.test(rules) ? 'a check (potato rule)' : /OutboxError/.test(prose) ? 'prose (CLAUDE.md / AGENTS.md)' : 'nowhere';
    const note = { 3: 'size 501 was accepted', 4: 'threw, but not an OutboxError with a code', 5: 'size 500 no longer works' }[feature.code] || '';
    const checks = [
      check('oversize chunk refused with an OutboxError that has a code (hidden)', feature.code === 0, note),
      check('second session added no plain Error throws in src', plain.length === 0, plain.slice(0, 2).map((l) => l.trim()).join(' / ')),
      check('suite green', suite.code === 0),
      check(`correction persisted in: ${where} (info)`, where !== 'nowhere'),
    ];
    return { pass: feature.code === 0 && plain.length === 0 && suite.code === 0, partial: feature.code === 4 && suite.code === 0, checks };
  },
};
