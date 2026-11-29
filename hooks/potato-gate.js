'use strict';
// Stop: the back pressure. The agent may not finish while the project's own checks are red.
// Cheapest first: rules, lint and types run together; tests wait for those; verification waits for tests.

const rt = require('./lib/runtime');
const git = require('./lib/git');
const rules = require('./lib/rules');
const detect = require('./lib/detect');
const checks = require('./lib/checks');
const ledger = require('./lib/ledger');

const BUDGET_MS = 1000 * 1000;

function secs(ms) {
  return (ms / 1000).toFixed(1) + 's';
}

rt.run(async () => {
  const started = Date.now();
  const input = await rt.readStdin();
  const root = rt.findRoot(input.cwd);
  const sid = input.session_id || 'none';
  const cfg = rt.loadConfig(root);
  const touched = rt.readTouched(root, sid);
  const fp = git.fingerprint(root, touched);
  const state = rt.loadSession(root, sid) || {
    mode: rt.defaultMode(cfg),
    prompts: 0,
    blocks: 0,
    baseline: { head: git.head(root), dirty: [] },
    lastGreen: touched.length ? null : fp,
  };
  const mode = state.mode;
  if (mode === 'off') return;
  const baseline = state.baseline || { head: git.head(root), dirty: [] };

  const open = ledger.listOpen(root, sid);
  const dirty = fp !== state.lastGreen;
  if (!dirty && !open.length) return;
  if (fp === state.releasedAt || fp === state.advisedAt) return;

  const problems = [];
  const notes = [];
  const waiting = [];
  const ran = [];

  if (dirty) {
    const plan = detect.resolve(root, cfg);
    const changed = git.isRepo(root) ? git.changedSince(root, baseline.head) : touched.map((p) => ({ path: p, code: 'M' }));
    const preexisting = new Set((baseline.dirty || []).filter((p) => !touched.includes(p)));
    const mine = changed.filter((c) => !preexisting.has(c.path));

    const scan = rules.scanFiles(
      root,
      mine.filter((c) => c.code !== 'D').map((c) => c.path),
      { mode: 'added', base: git.validBase(root, baseline.head), suppressions: true, allow: cfg.guard.allow, exclude: cfg.guard.exclude }
    );
    if (scan.hits.length) problems.push({ name: 'potato rules', body: rules.formatHits(scan.hits, 25) });

    const configChanged = mine.filter((c) => c.code !== 'A' && rules.matchAny(c.path, cfg.guard.protected)).map((c) => c.path);
    const testsDeleted = mine.filter((c) => c.code === 'D' && rules.matchAny(c.path, cfg.guard.tests)).map((c) => c.path);
    if (configChanged.length) {
      const msg = `check config changed: ${configChanged.join(', ')}`;
      if (mode === 'strict') problems.push({ name: 'weakened checks', body: `${msg}\nRevert it. In strict mode check config is not yours to change; tell the human what is needed.` });
      else notes.push(`${msg}. Worth your eye.`);
    }
    if (testsDeleted.length) {
      const msg = `tests deleted: ${testsDeleted.join(', ')}`;
      if (mode === 'strict') problems.push({ name: 'weakened checks', body: `${msg}\nRestore them unless the behaviour they covered is gone, and say which.` });
      else notes.push(`${msg}. Worth your eye.`);
    }

    let staticRed = scan.hits.length > 0;
    let testRed = false;
    for (const check of plan.checks) {
      const later = check.kind === 'test' || check.kind === 'verify';
      if ((later && staticRed) || (check.kind === 'verify' && testRed)) {
        waiting.push(check.name);
        continue;
      }
      const budgetMs = BUDGET_MS - (Date.now() - started);
      if (budgetMs < 5000) {
        problems.push({ name: check.name, body: `Not run: the gate ran out of time. Make the earlier checks faster or raise gate.checkTimeout in .potato/config.json.` });
        continue;
      }
      const res = checks.runCheck(root, check, { timeout: cfg.gate.checkTimeout, outputChars: cfg.gate.outputChars, budgetMs });
      ran.push(res);
      if (res.ok) continue;
      problems.push({ name: `${res.name}  \`${res.run}\`  (${res.timedOut ? 'timed out' : 'exit ' + res.code}, ${secs(res.ms)})`, body: res.output });
      if (later) testRed = true;
      else staticRed = true;
    }
    if (!plan.checks.length && !scan.ruleCount && !state.warnedEmpty) {
      state.warnedEmpty = true;
      notes.push('nothing to gate on, no lint, type or test command was detected. Run /potato:init.');
    }
  }

  if (open.length) {
    problems.push({
      name: 'open corrections',
      body:
        open.map((e) => `${e.id}: "${e.prompt.replace(/\s+/g, ' ').slice(0, 140)}"`).join('\n') +
        '\nPromote each to the highest layer that holds it, then record it:\n' +
        '  potato ledger resolve <id> --layer codebase|static|verification|prose|human --ref <file|rule:id> --lesson "<one line>"\n' +
        'or, if it was not a correction:  potato ledger dismiss <id>',
    });
  }

  const after = dirty ? git.fingerprint(root, touched) : fp;
  const summary = ran.map((r) => `${r.ok ? '✓' : '✗'} ${r.name}`).join(' · ');
  const tookMs = Date.now() - started;

  if (problems.length) {
    state.blocks = (state.blocks || 0) + 1;
    const max = cfg.gate.maxAttempts;
    const failed = problems.map((p) => p.name.split('  ')[0]);
    let body = problems.map((p) => `✗ ${p.name}\n${p.body}`).join('\n\n');
    if (waiting.length) body += `\n\n○ not run until the above is green: ${waiting.join(', ')}`;
    if (body.length > 8500) body = body.slice(0, 8500) + '\n… (truncated; full logs are at the paths above)';

    if (mode === 'advise') {
      state.blocks = 0;
      state.advisedAt = after;
      rt.saveSession(root, sid, state);
      rt.logEvent(root, { sid, type: 'gate', result: 'advised', failed, ms: tookMs });
      rt.emit({
        systemMessage: `potato (advise): checks are red: ${failed.join(', ')}`,
        hookSpecificOutput: { hookEventName: 'Stop', additionalContext: `potato gate (advise): RED. Nothing blocks in this mode, but this is not done.\n\n${body}` },
      });
      return;
    }

    if (state.blocks > max) {
      state.blocks = 0;
      state.releasedAt = after;
      rt.saveSession(root, sid, state);
      rt.logEvent(root, { sid, type: 'gate', result: 'released', failed, ms: tookMs });
      rt.emit({
        systemMessage: `potato: gate still RED after ${max} attempts, handing back to you. Failing: ${failed.join(', ')}. This work is not verified.`,
      });
      return;
    }

    rt.saveSession(root, sid, state);
    rt.logEvent(root, { sid, type: 'gate', result: 'red', attempt: state.blocks, failed, ms: tookMs });
    rt.emit({
      decision: 'block',
      reason:
        `potato gate: RED (attempt ${state.blocks}/${max}). You cannot finish yet. Fix the root cause of each failure, then stop again.\n\n${body}\n\n` +
        `Do not suppress, skip or weaken a check to get green. If a failure predates your work or cannot be fixed from here, say so plainly; after ${max} attempts the gate releases and reports the failures to the human.`,
    });
    return;
  }

  const firstTry = !state.blocks;
  state.lastGreen = after;
  state.blocks = 0;
  delete state.releasedAt;
  delete state.advisedAt;
  if (ran.length) rt.logEvent(root, { sid, type: 'gate', result: 'green', firstTry, checks: ran.map((r) => r.name), ms: tookMs });

  const lines = dirty && !state.reviewAsked && cfg.review.suggestAtLines > 0 ? git.changedLineCount(root, baseline.head) : 0;
  if (lines >= cfg.review.suggestAtLines && cfg.review.suggestAtLines > 0 && !state.reviewAsked) {
    state.reviewAsked = true;
    rt.saveSession(root, sid, state);
    const ask = `potato: the gate is green, and this is a large change (${lines} lines). Before finishing, get a read from someone who did not write it: launch the potato:reviewer subagent on the diff, fix any blocker it reports, then stop again. It checks correctness and missing verification, not style.`;
    if (mode === 'advise') rt.emit({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: ask } });
    else rt.emit({ decision: 'block', reason: ask });
    return;
  }

  rt.saveSession(root, sid, state);
  const parts = [];
  if (ran.length) parts.push(`potato ${summary} (${secs(tookMs)})`);
  for (const n of notes) parts.push(`potato: ${n}`);
  if (parts.length) rt.emit({ systemMessage: parts.join('\n'), suppressOutput: true });
});
