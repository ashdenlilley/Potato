'use strict';
// PreCompact: what this hook prints becomes instructions for the compaction summary. The summary is
// what loses track of which files a session touched, so it is handed those facts to keep.

const rt = require('./lib/runtime');
const instructions = require('./lib/instructions');

rt.run(async () => {
  const input = await rt.readStdin();
  const root = rt.findRoot(input.cwd);
  const sid = input.session_id || 'none';
  const state = rt.loadSession(root, sid);
  if (!state || state.mode === 'off') return;
  const facts = instructions.carried(root, sid, state);
  if (!facts) return;
  const text = `Keep these facts in the summary as written; they are read from disk:\n${facts}`;
  rt.count(root, sid, { hook: 'compact', chars: text.length });
  process.stdout.write(text + '\n');
});
