'use strict';
// SubagentStart: SessionStart context never reaches subagents. Writers get the short loop;
// every subagent is asked for a compact report, because its report lands in the parent's context.

const rt = require('./lib/runtime');
const instructions = require('./lib/instructions');
const { enter } = require('./lib/baseline');

const READ_ONLY = /^(Explore|Plan|claude-code-guide|statusline-setup|web-fetch)$/i;
const OWN_FORMAT = /^(potato:)?(reviewer|trimmer)$/i;

rt.run(async () => {
  const input = await rt.readStdin();
  const root = enter(input);
  const state = rt.loadSession(root, input.session_id || 'none');
  const mode = state ? state.mode : rt.defaultMode(rt.loadConfig(root));
  const type = input.agent_type || '';
  if (mode === 'off' || OWN_FORMAT.test(type)) return;
  rt.emitContext('SubagentStart', instructions.subagent(mode, READ_ONLY.test(type)));
});
