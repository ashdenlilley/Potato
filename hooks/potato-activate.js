'use strict';
// SessionStart: set the mode, record the baseline the gate measures against, inject the loop.

const path = require('path');
const rt = require('./lib/runtime');
const git = require('./lib/git');
const detect = require('./lib/detect');
const instructions = require('./lib/instructions');

rt.run(async () => {
  const input = await rt.readStdin();
  const root = rt.findRoot(input.cwd);
  const sid = input.session_id || 'none';
  const cfg = rt.loadConfig(root);
  const prior = rt.loadSession(root, sid);
  const keep = prior && ['compact', 'resume'].includes(input.source);
  const mode = keep ? prior.mode : rt.defaultMode(cfg);

  const state = keep
    ? prior
    : {
        mode,
        startedAt: new Date().toISOString(),
        // A resumed conversation already has history, so its first prompt can be a correction.
        prompts: input.source === 'resume' ? 1 : 0,
        blocks: 0,
        reviewAsked: false,
        baseline: { head: git.head(root), dirty: git.status(root).map((s) => s.path) },
        lastGreen: git.fingerprint(root, []),
      };
  state.notion = {
    enabled: /^(true|1|yes|on)$/i.test(rt.userOption('notion_summaries')),
    page: rt.userOption('notion_page'),
  };
  rt.saveSession(root, sid, state);

  const dir = rt.stateDir(root);
  rt.prune(path.join(dir, 'sessions'), 14);
  rt.prune(path.join(dir, 'open'), 14);
  rt.prune(path.join(dir, 'logs'), 14);

  if (mode === 'off') return;
  rt.emitContext('SessionStart', instructions.full(mode, root, cfg, detect.resolve(root, cfg)));
});
