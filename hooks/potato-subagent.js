'use strict';
// SubagentStart: SessionStart context never reaches subagents, so writers get the short version.

const rt = require('./lib/runtime');
const instructions = require('./lib/instructions');

const READ_ONLY = /^(Explore|Plan|claude-code-guide|statusline-setup|web-fetch|potato:reviewer|reviewer)$/i;

rt.run(async () => {
  const input = await rt.readStdin();
  const root = rt.findRoot(input.cwd);
  const state = rt.loadSession(root, input.session_id || 'none');
  const mode = state ? state.mode : rt.defaultMode(rt.loadConfig(root));
  if (mode === 'off' || READ_ONLY.test(input.agent_type || '')) return;
  rt.emitContext('SubagentStart', instructions.subagent(mode));
});
