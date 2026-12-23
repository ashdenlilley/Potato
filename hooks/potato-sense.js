'use strict';
// PostToolUse on file edits: the fast loop. Rules and the per-file linter run now, so the
// agent hears about a mistake one tool call after making it instead of at the end.

const path = require('path');
const rt = require('./lib/runtime');
const { potato } = require('./lib/command');
const git = require('./lib/git');
const rules = require('./lib/rules');
const detect = require('./lib/detect');
const checks = require('./lib/checks');
const prose = require('./lib/prose');
const approvals = require('./lib/approvals');
const ledger = require('./lib/ledger');
const { enter } = require('./lib/baseline');

rt.run(async () => {
  const input = await rt.readStdin();
  const sid = input.session_id || 'none';
  const ti = input.tool_input || {};
  const file = ti.file_path || ti.notebook_path;
  if (!file) return;
  // A file is checked by the worktree it is in, which need not be the one Claude is in.
  const root = enter(input, path.dirname(path.resolve(input.cwd || '', file)));
  const rel = rt.relTo(root, path.resolve(input.cwd || root, file));
  if (rel.startsWith('..')) return;
  rt.recordTouched(root, sid, rel);

  const cfg = rt.loadConfig(root);
  const state = rt.loadSession(root, sid);
  const mode = state ? state.mode : rt.defaultMode(cfg);
  if (mode === 'off') return;

  // The guard asked about this call and it ran, so a person said yes. On record for the gate, for CI and for whoever
  // builds on it.
  const marks = approvals.approve(root, sid, input.tool_use_id);
  if (marks) {
    const at = rules.allLines(root, rel).find((l) => marks.some((m) => m.lines.includes(l.text.trim())));
    ledger.addDebt(root, {
      what: `Approved by a person: ${marks.map((m) => `${m.what} (${m.id}) in ${rel}: ${m.lines.join(' / ')}`).join('; ')}`,
      upgrade: 'when what it hides is fixed: take the marker out and pay this entry',
      ref: at ? `${rel}:${at.n}` : rel,
      auto: true,
      accepts: marks,
    });
    rt.logEvent(root, { sid, type: 'guard', kind: 'suppression', decision: 'approved', target: rel });
  }

  const sections = [];
  const base = git.validBase(root, state && state.baseline ? state.baseline.head : null);
  let scan = rules.scanFiles(root, [rel], { mode: 'added', base });
  // A moved file's old lines are not new, as the Stop gate already knows. Asked only when something hit,
  // so a clean edit pays nothing for it. A file moved with a plain mv is untracked; it is paired on a
  // temporary index if the session created it.
  if (scan.hits.length) {
    scan = git.withMoveIndex(root, base, git.createdFiles(root, state, rel), (env) => {
      const from = git.renamedFrom(root, base, rel, env);
      return from ? rules.scanFiles(root, [rel], { mode: 'added', base, renames: { [rel]: from }, env }) : scan;
    });
  }
  if (scan.hits.length) sections.push(`potato rules:\n${rules.formatHits(scan.hits, 15)}`);

  const ran = checks.runOnEdit(root, rel, detect.resolve(root, cfg).onEdit);
  // For the human, not the agent, which did not write the rule or the command and cannot mend either by editing.
  const forHuman = scan.slow.map((s) => `potato: ${s.message}.`);
  for (const f of ran.filter((x) => x.cannot)) forHuman.push(`potato: the edit check "${f.name}" did not run: ${f.cannot.replace('have the human correct', 'correct')}`);
  for (const f of ran.filter((x) => !x.cannot)) sections.push(`${f.name}:\n${f.output}`);

  let nudge = '';
  const isProse = cfg.prose.files.includes(rel) || rules.matchGlob(rel, '.claude/rules/**');
  if (isProse) {
    const stale = prose.lint(root, cfg, rel).filter((f) => prose.ERRORS.has(f.id));
    if (stale.length) sections.push(`prose lint:\n${prose.format(stale.slice(0, 10))}`);
  }
  const grew = input.tool_name === 'Write' || String(ti.new_string || '').length > String(ti.old_string || '').length;
  if (isProse && grew) {
    const n = rules.allLines(root, rel).length;
    const over = n > cfg.prose.budget ? ` It is now ${n} lines, over the ${cfg.prose.budget}-line budget.` : '';
    nudge = `potato: ${rel} is prose, layer 4. Every line is re-read on every task and can still be missed.${over} If what you added is a rule with no exceptions, make it a check (\`${potato('rule add')}\`, a lint rule, a type, a test) and delete the line. Keep prose for judgment only.`;
  }

  if (!sections.length && !nudge && !forHuman.length) return;
  const out = {};
  // Said each time, as each edit waited for it or went unchecked.
  if (forHuman.length) out.systemMessage = forHuman.join('\n');
  if (sections.length) {
    rt.logEvent(root, { sid, type: 'sense', file: rel, failed: sections.map((s) => s.split(':')[0]) });
    const text = `potato: ${rel} fails a check. Fix the root cause now, before building on it.\n\n${sections.join('\n\n')}`;
    if (mode === 'advise') nudge = nudge ? `${text}\n\n${nudge}` : text;
    else {
      out.decision = 'block';
      out.reason = text;
    }
  }
  if (nudge) out.hookSpecificOutput = { hookEventName: 'PostToolUse', additionalContext: nudge };
  rt.emit(out);
});
