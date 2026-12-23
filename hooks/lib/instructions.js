'use strict';
// The only prose the plugin injects. Kept short on purpose: prose is layer 4.

const fs = require('fs');
const path = require('path');
const ledger = require('./ledger');
const git = require('./git');
const rt = require('./runtime');
const { loadRules } = require('./rules');
const { potato } = require('./command');

const PYRAMID = `The pyramid. Push every fix as high as it holds; cost rises downward.
1 codebase: make the mistake unwritable (types, API shape, one paved path, delete the bad example).
2 static: a lint rule, type, test or CI check. \`potato rule add\` bans a pattern in one command.
3 verification: run it and keep the proof.
4 prose: CLAUDE.md, AGENTS.md, skills. Only for judgment no check can express.
5 human review: last resort; the human reads evidence, not every line.`;

// Less code, never fewer checks. The second sentence is there so that "smallest" is not read as "thinnest".
const LADDER = `Smallest complete change. Take the first that fully works: not needed, so skip it and say so in a line; already in this codebase, so use it as the code around it does; the standard library; an installed dependency; otherwise the least new code. No options, abstractions, files or flexibility nobody asked for.
Complete still means validated input, handled errors and one focused test for anything with logic.`;

const LOOP = {
  advise: `Loop (advise: nothing blocks, but treat feedback as if it did):
- Each edit is checked and failures come back to you. Fix the root cause, not the symptom.
- When you finish, the project's lint, types and tests run and any failure is reported.
- New suppressions, skipped tests, check-config edits and new dependencies are flagged.`,
  gate: `Loop:
- Each edit is checked and failures come back to you. Fix the root cause, not the symptom.
- You cannot finish while lint, types or tests are red. The gate runs when you stop.
- New suppressions and skipped tests are refused unless the human approves. Edits to check config or CI, and new dependencies, ask first.`,
  strict: `Loop (strict: nobody is watching):
- Each edit is checked and failures come back to you. Fix the root cause, not the symptom.
- You cannot finish while lint, types or tests are red. The gate runs when you stop.
- New suppressions, skipped tests, new dependencies, and edits to check config or CI are refused. If one is needed, stop and say so.`,
};

// Facts, not orders: this is read once, before anybody has said what the session is for.
const testFirst = (mode, confirm) =>
  `Test-first: the gate ${mode === 'advise' ? 'reports' : 'refuses'} a logic change with no test change (exempt: comments, types, removed functions, bugs whose test you first saw fail). ` +
  `Work starts by naming the seams, the public interfaces its tests will use, ${confirm ? "and getting the human's yes to them (with nobody to ask, they are stated)" : 'without waiting for an answer'}; ` +
  'then one failing test at a time, each with only the code that passes it. The potato:tdd skill has the rest.';

const PROMOTE_NOW = `- A human correction is logged as c-<id>. Apply it. If the lesson lasts beyond the task, promote it as high as it holds and record where:
  \`potato ledger resolve <id> --layer codebase|static|verification|prose|human --ref <file|rule:id> --lesson "<one line>"\`
  (prose/human need --why-not. Not a correction: \`potato ledger dismiss <id>\`. Caught it yourself: \`potato ledger add\`.)`;

const PROMOTE_LATER =
  '- A human correction is logged as c-<id> in .potato/backlog/ and becomes a check in a later run. Apply it now and carry on; do not promote it in this session.';

const DEBT = '- A knowing shortcut goes in the debt ledger, not a comment: `potato debt add --what "<shortcut>" --upgrade "<when to fix it>"`.';

const REPORT = `Report. After changing files, end with these four labelled lines (the gate checks):
Changed: <what, in a line>
Verified: <what you ran -> result, or "left to the gate">
Not verified: <what you did not check, or "nothing">
Needs you: <decisions or review the human owes, or "nothing">
The gate runs the checks when you stop and reuses a green \`potato doctor\` on an unchanged tree, so never run the suite just for this line.
Write plainly everywhere: answer first, no preamble or recap, full sentences.`;

const SUBAGENT_REPORT =
  'Report back compactly: findings as path:line with one line each, the evidence (command -> result), and what you did not check. No narrative of your process, no restating the task.';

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
  const backlog = ledger.listBacklog(root);
  if (backlog.length) rows.push(`Backlog: ${backlog.length} correction(s) waiting to become checks (\`${potato('ledger open')}\`; /potato:promote clears them).`);
  const debt = ledger.listDebt(root);
  if (debt.length) rows.push(`Debt: ${debt.length} open shortcut(s). \`${potato('debt list')}\` before building on them.`);
  const over = proseStatus(root, cfg);
  if (over.length) rows.push('Prose over budget: ' + over.join('; ') + '. Move rules up the pyramid instead of adding lines.');
  if (cfg.error) rows.push('Config: ' + cfg.error);
  if (rules.error) rows.push('Rules: ' + rules.error);
  return rows.join('\n');
}

// untested: this session has no test-first line, because the human wants no tests or a loop has its own.
function full(mode, root, cfg, plan, untested) {
  return [
    `POTATO MODE: ${mode}. You are trusted to work unattended because checks, not prose, hold the line.`,
    `\`potato <command>\` below is short for \`${potato('<command>')}\`.`,
    PYRAMID,
    LADDER,
    cfg.gate.preexisting === 'report'
      ? LOOP[mode].replace('You cannot finish while lint, types or tests are red.', 'You cannot finish with a lint, type or test failure this session introduced. Failures that were already there are reported to the human, not yours to fix unless asked.')
      : LOOP[mode],
    ...(cfg.tdd.enabled && !untested ? [testFirst(mode, cfg.tdd.confirm)] : []),
    `Ratchet:\n${cfg.ratchet.promote === 'later' ? PROMOTE_LATER : PROMOTE_NOW}\n${DEBT}`,
    cfg.report.required && mode !== 'advise' ? REPORT : REPORT.split('\n').slice(-1)[0],
    status(root, cfg, plan),
  ].join('\n\n');
}

// After compaction the summary is all the model has of the session. These facts are read from disk instead:
// what the session changed, where the gate stands, and corrections still open. '' when there is nothing to carry.
function carried(root, sid, state) {
  const rows = [];
  const files = git.sessionChanges(root, state, rt.readTouched(root, sid)).map((c) => (c.code === 'D' ? `${c.path} (deleted)` : c.path));
  if (files.length) rows.push(`- Changed this session: ${files.slice(0, 12).join(', ')}${files.length > 12 ? ` and ${files.length - 12} more` : ''}`);
  const g = state && state.gate;
  const failing = g && g.failed && g.failed.length ? `, failing: ${g.failed.join(', ')}` : '';
  if (g) rows.push(`- Last gate: ${g.result === 'green' ? 'green' : g.result === 'unchecked' ? 'nothing was checked' : g.result === 'released' ? `handed back RED${failing}` : `RED${failing}`}`);
  for (const e of ledger.listOpen(root, sid).slice(0, 3)) rows.push(`- Open correction ${e.id}: "${e.prompt.replace(/\s+/g, ' ').slice(0, 140)}"`);
  return rows.join('\n');
}

// Writers get the loop; read-only agents only get the report shape, which protects the parent's context.
function subagent(mode, readOnly) {
  if (readOnly) return SUBAGENT_REPORT;
  return [
    `POTATO MODE: ${mode}. Your edits are checked as you make them, and the parent cannot finish while lint, types or tests are red.`,
    'Fix root causes. Suppressions, skipped tests and check-config edits are refused. Extend existing code before adding new, and do not add dependencies.',
    SUBAGENT_REPORT + ' Name any mistake a check could have caught so the parent can promote it.',
  ].join('\n');
}

module.exports = { full, subagent, status, proseStatus, carried };
