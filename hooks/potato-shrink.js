'use strict';
// PostToolUse on the shell tools: success should be quiet. Long output from a command that succeeded is
// folded to its head and tail before the model reads it; the full text stays on disk.
// A failed command arrives as PostToolUseFailure and is never folded, only looked at for tests that were already red.
// (A few commands whose non-zero exit is not an error, such as diff and grep, do arrive here; they are folded like any other.)

const path = require('path');
const rt = require('./lib/runtime');
const seenred = require('./lib/seenred');

function cutHead(text, n) {
  const s = text.slice(0, n);
  const at = s.lastIndexOf('\n');
  return at > n * 0.5 ? s.slice(0, at) : s;
}

function cutTail(text, n) {
  const s = text.slice(-n);
  const at = s.indexOf('\n');
  return at >= 0 && at < n * 0.5 ? s.slice(at + 1) : s;
}

rt.run(async () => {
  const input = await rt.readStdin();
  const resp = input.tool_response;
  if (input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') return;
  const root = rt.findRoot(input.cwd);
  const sid = input.session_id || 'none';
  const cfg = rt.loadConfig(root);
  const state = rt.loadSession(root, sid);
  const mode = state ? state.mode : rt.defaultMode(cfg);
  if (mode === 'off') return;
  if (cfg.tdd.enabled) seenred.note(root, sid, state, cfg, input);
  if (!cfg.shrink.enabled || !resp || typeof resp.stdout !== 'string' || resp.isImage) return;
  const ti = input.tool_input || {};

  const max = Math.max(1000, cfg.shrink.maxChars);
  const stderr = typeof resp.stderr === 'string' ? resp.stderr : '';
  if (resp.stdout.length + stderr.length <= max) return;

  const base = input.scratchpad_dir || path.join(rt.stateDir(root), 'logs');
  const dir = input.scratchpad_dir ? path.join(base, 'potato-output') : base;
  const file = path.join(dir, `bash-${String(input.tool_use_id || Date.now()).replace(/[^A-Za-z0-9_-]/g, '_')}.log`);
  const command = ti.command || '';
  rt.writePrivate(file, `$ ${command}\n\n${resp.stdout}${stderr ? `\n--- stderr ---\n${stderr}` : ''}`);

  const fold = (text, budget) => {
    if (text.length <= budget) return text;
    const head = cutHead(text, Math.floor(budget * 0.3));
    const tail = cutTail(text, Math.floor(budget * 0.6));
    const lines = text.split('\n').length - head.split('\n').length - tail.split('\n').length;
    return `${head}\n… [potato folded ${Math.max(lines, 0)} lines (${text.length - head.length - tail.length} chars). Full output: ${file} . Search that file instead of re-running the command.] …\n${tail}`;
  };
  const errBudget = Math.min(stderr.length, Math.floor(max * 0.25));
  const out = fold(resp.stdout, max - errBudget);
  const err = fold(stderr, Math.max(errBudget, 500));
  rt.count(root, sid, { saved: resp.stdout.length + stderr.length - out.length - err.length });
  rt.logEvent(root, { sid, type: 'shrink', saved: resp.stdout.length + stderr.length - out.length - err.length });
  rt.emit({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...resp, stdout: out, stderr: err } } });
});
