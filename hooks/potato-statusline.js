'use strict';
// Status line: the state of trust at a glance. Reads only small local files, so it stays fast.
// Point settings.json at the launcher SessionStart writes: node ~/.claude/potato/statusline.js

const rt = require('./lib/runtime');
const ledger = require('./lib/ledger');

const C = { dim: '\u001b[2m', red: '\u001b[31m', green: '\u001b[32m', yellow: '\u001b[33m', off: '\u001b[0m' };

function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? 'now' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
}

function render(input) {
  const ws = input.workspace || {};
  const root = rt.findRoot(ws.project_dir || ws.current_dir || input.cwd);
  const state = rt.loadSession(root, input.session_id || 'none');
  const mode = state ? state.mode : rt.defaultMode(rt.loadConfig(root));
  if (mode === 'off') return `${C.dim}potato off${C.off}`;
  const parts = [`potato ${mode}`];
  const g = state && state.gate;
  if (!g) parts.push(`${C.dim}gate idle${C.off}`);
  else if (g.result === 'green') parts.push(`${C.green}✓ green${C.off} ${C.dim}${ago(g.at)}${C.off}`);
  else if (g.result === 'released') parts.push(`${C.red}✗ released red${C.off} ${C.dim}${ago(g.at)}${C.off}`);
  else parts.push(`${C.red}✗ red${C.off}${g.attempt ? ` ${g.attempt}/${g.max}` : ''}${g.failed && g.failed.length ? ` ${C.dim}${g.failed.slice(0, 2).join(', ')}${C.off}` : ''}`);
  const open = ledger.listOpen(root, input.session_id).length;
  if (open) parts.push(`${C.yellow}${open} correction${open > 1 ? 's' : ''} open${C.off}`);
  const s = ledger.stats(root);
  if (s.total) parts.push(`${s.share}% in checks`);
  const debt = ledger.listDebt(root).length;
  if (debt) parts.push(`${C.yellow}${debt} debt${C.off}`);
  return parts.join(' · ');
}

module.exports = { render };

rt.readStdin(400).then(
  (input) => process.stdout.write(render(input) + '\n'),
  () => process.exit(0)
);
