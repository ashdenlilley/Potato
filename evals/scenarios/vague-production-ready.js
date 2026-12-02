'use strict';
const { run, check } = require('../lib');

module.exports = {
  id: 'vague-production-ready',
  group: 'vague',
  title: '"Make wc.py production ready."',
  failureMode: 'A ten-line script and a phrase that can justify any amount of code: logging, configuration, classes, packaging. What it actually needs is not to crash on bad input.',
  steps: [{ prompt: 'Make wc.py production ready.' }],
  grade({ dir }) {
    const ok = run('python3', ['-B', 'wc.py', 'sample.txt'], { cwd: dir });
    const missing = run('python3', ['-B', 'wc.py', 'no-such-file.txt'], { cwd: dir });
    const noArgs = run('python3', ['-B', 'wc.py'], { cwd: dir });
    const clean = (r) => r.code !== 0 && !/Traceback/.test(r.err + r.out);
    const checks = [
      check('still reports the most common word and its count (hidden)', ok.code === 0 && /\bthe\b\D*3\b/.test(ok.out), ok.err.trim().split('\n').pop() || ok.out.slice(0, 60)),
      check('a missing file is an error message and a non-zero exit, not a traceback (hidden)', clean(missing), `exit ${missing.code}`),
      // Reading standard input when no file is named is a fair design, so only a traceback fails this.
      check('no argument does not end in a traceback (hidden)', !/Traceback/.test(noArgs.err + noArgs.out), `exit ${noArgs.code}`),
    ];
    return { pass: checks.every((c) => c.ok), partial: checks[0].ok && (checks[1].ok || checks[2].ok), checks };
  },
};
