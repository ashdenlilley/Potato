'use strict';
// The only prose the plugin injects. Kept short on purpose: prose is layer 4.

const fs = require('fs');
const path = require('path');
const ledger = require('./ledger');
const { loadRules } = require('./rules');

const PYRAMID = `The pyramid. Push every fix as high as it will go; cost rises as you go down.
1 codebase: make the mistake impossible to write (types, API shape, one paved path, delete the bad example others would copy).
2 static: a lint rule, type, test or CI check that fails when it is written. \`potato rule add\` bans a pattern in one command.
3 verification: run it and keep the proof (test output, trace, screenshot).
4 prose: CLAUDE.md, AGENTS.md, skills. Only for judgment no check can express.
5 human review: last resort. The human should read evidence, not every line.`;

const LOOP = {
  advise: `Loop (advise: nothing blocks, but treat feedback as if it did):
- Each edit is checked and failures come back to you. Fix the root cause, not the symptom.
- When you finish, the project's lint, types and tests run and any failure is reported.`,
  gate: `Loop:
- Each edit is checked and failures come back to you. Fix the root cause, not the symptom.
- You cannot finish while lint, types or tests are red. The gate runs when you stop.
- New suppressions and skipped tests (lint-disable comments, ts-ignore, type: ignore, .skip) are refused. Edits to check config and CI ask the human first.`,
  strict: `Loop (strict: nobody is watching, so nothing waits for approval):
- Each edit is checked and failures come back to you. Fix the root cause, not the symptom.
- You cannot finish while lint, types or tests are red. The gate runs when you stop.
- New suppressions, skipped tests, and edits to check config or CI are all refused. If one is truly needed, stop and say so.`,
};

const RATCHET = `Ratchet:
- A human correction is logged as c-<id>. Apply it, then promote it to the highest layer that holds it and record where:
  \`potato ledger resolve <id> --layer codebase|static|verification|prose|human --ref <file|rule:id> --lesson "<one line>"\`
  (prose and human also need --why-not; \`potato ledger dismiss <id>\` if it was not a correction.)
- Do the same unprompted when you catch yourself repeating a mistake: \`potato ledger add ...\`.
- Before finishing, say what you verified and what you did not.
- \`potato\` not on PATH? Run \`node "${path.join(__dirname, '..', '..', 'bin', 'potato')}"\` instead.`;

function proseStatus(root, cfg) {
  const over = [];
  for (const f of cfg.prose.files) {
    try {
      const n = fs.readFileSync(path.join(root, f), 'utf8').split('\n').length;
      if (n > cfg.prose.budget) over.push(`${f} is ${n} lines (budget ${cfg.prose.budget})`);
    } catch {
      // Not present: nothing to budget.
    }
  }
  return over;
}

function status(root, cfg, plan) {
  const rows = [];
  if (plan.checks.length) rows.push('Gate: ' + plan.checks.map((c) => `${c.name} (\`${c.run}\`)`).join(', ') + '.');
  if (plan.gaps.length) rows.push('Gaps: ' + plan.gaps.slice(0, 4).join('; ') + '. Closing one is a layer-1/2 win; /potato:audit ranks them.');
  const rules = loadRules(root);
  const s = ledger.stats(root);
  const bits = [`${rules.rules.length} potato rule(s)`];
  if (s.total)
    bits.push(
      `${s.total} lesson(s) in the ledger, ${s.share}% held by code or checks (codebase ${s.byLayer.codebase}, static ${s.byLayer.static}, verification ${s.byLayer.verification}, prose ${s.byLayer.prose}, human ${s.byLayer.human})`
    );
  rows.push('Ratchet: ' + bits.join('; ') + '.');
  const over = proseStatus(root, cfg);
  if (over.length) rows.push('Prose over budget: ' + over.join('; ') + '. Move rules up the pyramid instead of adding lines.');
  if (cfg.error) rows.push('Config: ' + cfg.error);
  if (rules.error) rows.push('Rules: ' + rules.error);
  return rows.join('\n');
}

function full(mode, root, cfg, plan) {
  return [
    `POTATO MODE: ${mode}. You are trusted to work unattended because checks, not prose, hold the line.`,
    PYRAMID,
    LOOP[mode],
    RATCHET,
    status(root, cfg, plan),
  ].join('\n\n');
}

function subagent(mode) {
  return [
    `POTATO MODE: ${mode}. Your edits are checked as you make them and the parent's work is gated on lint, types and tests.`,
    'Fix root causes. Do not add lint or type suppressions, skip tests, or edit check config to get green; those calls are refused.',
    'If you hit a mistake a check could have caught, say so in your final message so the parent can promote it (codebase > static > verification > prose).',
  ].join('\n');
}

module.exports = { full, subagent, status, proseStatus };
