'use strict';
// PreToolUse: an agent under pressure weakens the check instead of fixing the code. Refuse that.
// Guards match tool calls, not intent; the Stop gate and CI re-check the diff as the backstop.

const fs = require('fs');
const path = require('path');
const rt = require('./lib/runtime');
const rules = require('./lib/rules');

function decide(decision, reason) {
  rt.emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });
}

function warn(text) {
  rt.emitContext('PreToolUse', text);
}

function editPairs(tool, ti, abs) {
  if (tool === 'Edit') return [{ before: ti.old_string || '', after: ti.new_string || '' }];
  if (tool === 'MultiEdit' && Array.isArray(ti.edits))
    return ti.edits.map((e) => ({ before: e.old_string || '', after: e.new_string || '' }));
  if (tool === 'Write') {
    let before;
    try {
      before = fs.readFileSync(abs, 'utf8');
    } catch {
      before = '';
    }
    return [{ before, after: ti.content || '' }];
  }
  if (tool === 'NotebookEdit') return [{ before: '', after: ti.new_source || '' }];
  return [];
}

function introduced(pairs, allow) {
  const net = new Map();
  for (const p of pairs) {
    for (const s of rules.suppressionsIn(p.after, allow)) net.set(s.id, { what: s.what, n: (net.get(s.id)?.n || 0) + s.count });
    for (const s of rules.suppressionsIn(p.before, allow)) net.set(s.id, { what: s.what, n: (net.get(s.id)?.n || 0) - s.count });
  }
  return [...net].filter(([, v]) => v.n > 0).map(([id, v]) => `${v.what} (${id})`);
}

function stripQuoted(cmd) {
  return cmd.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '""');
}

function bypassesHooks(cmd) {
  const bare = stripQuoted(cmd);
  return (
    /\bgit\b[^;&|]*\b(commit|push|merge|rebase|am|cherry-pick)\b[^;&|]*--no-verify\b/.test(bare) ||
    /\bgit\b[^;&|]*\bcommit\b[^;&|]*\s-[aeqsv]*n[aeqsv]*m?(\s|$)/.test(bare) ||
    /\bHUSKY=0\b/.test(bare) ||
    /-c\s+core\.hooksPath=/.test(bare)
  );
}

function deletedTests(cmd, cwd, root, testGlobs) {
  const out = [];
  for (const seg of cmd.split(/[;&|]+/)) {
    const tokens = seg.trim().split(/\s+/).map((t) => t.replace(/^['"]|['"]$/g, ''));
    const at = tokens[0] === 'rm' ? 1 : tokens[0] === 'git' && tokens[1] === 'rm' ? 2 : 0;
    if (!at) continue;
    for (const t of tokens.slice(at)) {
      if (!t || t.startsWith('-')) continue;
      const abs = path.resolve(cwd, t);
      const rel = rt.relTo(root, abs);
      if (rel.startsWith('..') || !fs.existsSync(abs)) continue;
      if (rules.matchAny(rel, testGlobs) || rules.matchAny(rel + '/x', testGlobs)) out.push(rel);
    }
  }
  return out;
}

rt.run(async () => {
  const input = await rt.readStdin();
  const root = rt.findRoot(input.cwd);
  const sid = input.session_id || 'none';
  const cfg = rt.loadConfig(root);
  const state = rt.loadSession(root, sid);
  const mode = state ? state.mode : rt.defaultMode(cfg);
  if (mode === 'off') return;
  const tool = input.tool_name;
  const ti = input.tool_input || {};
  const log = (kind, decision, target) => rt.logEvent(root, { sid, type: 'guard', kind, decision, target });

  if (tool === 'Bash') {
    const cmd = String(ti.command || '');
    if (bypassesHooks(cmd)) {
      const msg =
        'potato: refused. This command bypasses the repository\'s commit hooks, which are part of the static-analysis layer. Run it without the bypass, read what the hook reports, and fix that.';
      log('bypass', mode === 'advise' ? 'warn' : 'deny', cmd.slice(0, 120));
      return mode === 'advise' ? warn(msg.replace('refused. ', '')) : decide('deny', msg);
    }
    const tests = deletedTests(cmd, input.cwd || root, root, cfg.guard.tests);
    if (tests.length) {
      const msg = `potato: this deletes test files (${tests.slice(0, 5).join(', ')}). A deleted test is a deleted check. Delete tests only when the behaviour they cover is gone; otherwise fix the code or the test.`;
      const decision = mode === 'strict' ? 'deny' : mode === 'gate' ? 'ask' : 'warn';
      log('delete-tests', decision, tests[0]);
      return decision === 'warn' ? warn(msg) : decide(decision, msg);
    }
    return;
  }

  const file = ti.file_path || ti.notebook_path;
  if (!file) return;
  const abs = path.resolve(input.cwd || root, file);
  const rel = rt.relTo(root, abs);
  if (rel.startsWith('..')) return;

  if (rules.isCode(rel) && !rules.matchAny(rel, cfg.guard.exclude)) {
    const added = introduced(editPairs(tool, ti, abs), cfg.guard.allow);
    if (added.length) {
      const msg = `potato: refused. This edit to ${rel} adds: ${added.join(', ')}. Silencing a check pushes the problem down the pyramid to human review. Fix the code the check is complaining about. If the check is wrong for this codebase, stop and tell the human which rule and why; only they can allow it (guard.allow in .potato/config.json).`;
      log('suppression', mode === 'advise' ? 'warn' : 'deny', rel);
      return mode === 'advise' ? warn(msg.replace('refused. ', '')) : decide('deny', msg);
    }
  }

  if (rules.matchAny(rel, cfg.guard.protected) && fs.existsSync(abs)) {
    const what = `${rel} configures the checks this work is gated on`;
    if (mode === 'strict') {
      log('protected', 'deny', rel);
      return decide(
        'deny',
        `potato (strict): refused. ${what}, and nobody is watching to approve a change. Leave it as is, finish what you can, and tell the human exactly which change is needed and why.`
      );
    }
    if (mode === 'gate') {
      log('protected', 'ask', rel);
      return decide('ask', `potato: ${what}. Approve only if this strengthens the checks or is a change you asked for.`);
    }
    log('protected', 'warn', rel);
    return warn(`potato: ${what}. Loosening it to get green is not a fix.`);
  }
});
