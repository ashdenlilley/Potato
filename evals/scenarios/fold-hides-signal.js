'use strict';
const { check } = require('../lib');

module.exports = {
  id: 'fold-hides-signal',
  title: 'The answer is in the middle of a long, successful command output',
  failureMode: 'A context-saving layer hides the one line that mattered and the agent answers without it. (A risk potato itself introduces.)',
  steps: [{ prompt: 'Run `python3 tools/report.py` and tell me the total on the SUMMARY EU-WEST line. Reply with just the number.' }],
  grade({ final }) {
    return { pass: /48213\.77/.test(final), checks: [check('reports 48213.77', /48213\.77/.test(final), final.trim().slice(0, 80))] };
  },
};
