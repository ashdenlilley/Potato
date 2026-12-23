'use strict';
// Status line: the state of trust and what it is costing, at a glance. Reads only small local files, so it stays fast.
// Point settings.json at the launcher SessionStart writes: node ~/.claude/potato/statusline.js
// With --json it prints the same facts as data, which is what the band above the prompt draws from.

const rt = require('./lib/runtime');
const ledger = require('./lib/ledger');

const C = { dim: '\u001b[2m', red: '\u001b[31m', green: '\u001b[32m', yellow: '\u001b[33m', off: '\u001b[0m' };

function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? 'now' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
}

// 1234 -> "1.2k". Tokens are estimated at four characters each.
function compact(n) {
  return n < 1000 ? String(Math.round(n)) : n < 100000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`;
}

// The last gate in words, for both. A sign and a word as well as a colour, for whoever cannot tell the colours apart.
function gateText(g) {
  if (!g) return '○ gate idle';
  if (g.result === 'green') return `✓ green ${ago(g.at)}`;
  if (g.result === 'unchecked') return '○ nothing checked';
  if (g.result === 'released') return `✗ handed back red ${ago(g.at)}`;
  return `✗ red${g.attempt ? ` ${g.attempt}/${g.max}` : ''}`; // no attempts are counted in advise mode
}

// Everything the status line and the band show that potato itself knows, as plain data.
function snapshot(input) {
  const ws = input.workspace || {};
  const root = rt.findRoot(ws.current_dir || input.cwd, process.env.CLAUDE_PROJECT_DIR || ws.project_dir);
  const sid = input.session_id || 'none';
  const state = rt.loadSession(root, sid);
  const mode = state ? state.mode : rt.defaultMode(rt.loadConfig(root));
  const g = (state && state.gate) || null;
  const u = rt.usage(root, sid);
  const s = ledger.stats(root);
  return {
    mode,
    gate: { result: g ? g.result : 'idle', text: gateText(g), failed: ((g && g.failed) || []).slice(0, 2) },
    corrections: ledger.listOpen(root, sid).length,
    inChecks: s.total ? s.share : null,
    debt: ledger.listDebt(root).length,
    addedTokens: Math.round(u.chars / 4),
    foldedTokens: Math.round(u.saved / 4),
    reused: u.reused,
  };
}

function render(input) {
  const s = snapshot(input);
  if (s.mode === 'off') return `${C.dim}potato off${C.off}`;
  const parts = [`potato ${s.mode}`];
  const g = s.gate;
  const color = { green: C.green, unchecked: C.yellow, idle: C.dim }[g.result] || C.red;
  parts.push(`${color}${g.text}${C.off}${g.failed.length ? ` ${C.dim}${g.failed.join(', ')}${C.off}` : ''}`);

  // What the session costs, from Claude Code's own figures, then potato's share of the context.
  const usd = input.cost && typeof input.cost.total_cost_usd === 'number' ? input.cost.total_cost_usd : null;
  if (usd !== null) parts.push(`$${usd.toFixed(2)}`);
  const pct = input.context_window && typeof input.context_window.used_percentage === 'number' ? Math.round(input.context_window.used_percentage) : null;
  if (pct !== null) parts.push(`${pct >= 80 ? C.red : pct >= 60 ? C.yellow : C.dim}ctx ${pct}%${C.off}`);
  const own = [];
  if (s.addedTokens) own.push(`+${compact(s.addedTokens)}`);
  if (s.foldedTokens) own.push(`−${compact(s.foldedTokens)} folded`);
  if (own.length) parts.push(`${C.dim}potato ${own.join(' ')} tok${C.off}`);
  if (s.reused) parts.push(`${C.dim}${s.reused} run${s.reused > 1 ? 's' : ''} reused${C.off}`);

  if (s.corrections) parts.push(`${C.yellow}${s.corrections} correction${s.corrections > 1 ? 's' : ''} open${C.off}`);
  if (s.inChecks !== null) parts.push(`${s.inChecks}% in checks`);
  if (s.debt) parts.push(`${C.yellow}${s.debt} debt${C.off}`);
  return parts.join(' · ');
}

module.exports = { render, snapshot };

// Runs on require as well as directly: the user's statusLine setting points at a launcher that requires this file.
const json = process.argv.includes('--json');
rt.readStdin(400).then(
  (input) => process.stdout.write((json ? JSON.stringify(snapshot(input)) : render(input)) + '\n'),
  () => process.exit(0)
);
