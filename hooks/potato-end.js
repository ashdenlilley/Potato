'use strict';
// SessionEnd: if the user opted in, publish the project summary to Notion.
// SessionEnd has a ~1.5s budget, so the upload runs detached and this hook returns at once.

const path = require('path');
const { spawn } = require('child_process');
const rt = require('./lib/runtime');
const loop = require('./lib/loop');
const summary = require('./lib/summary');
const others = require('./lib/others');

rt.run(async () => {
  const input = await rt.readStdin(500);
  // The project the session was for, also when it ends in another worktree.
  const at = rt.findRoot(input.cwd);
  const root = rt.homeRoot(at);
  const trees = [...new Set([root, at])];
  const sid = input.session_id || 'none';
  // A fragile loop lives in its session; once that ends (or is cleared) nothing would ever continue it.
  for (const r of trees) {
    others.ended(r, sid);
    const lp = loop.active(r);
    if (lp && lp.kind === 'fragile' && lp.owner === sid) loop.end(r, lp, `its session ended (${input.reason || 'exit'})`);
  }
  if (!summary.optedIn() || !rt.notionToken() || !rt.userOption('notion_page')) return;
  const worked = trees.flatMap((r) => rt.readEvents(r)).some((e) => e.sid === sid && (e.type === 'gate' || e.type === 'correction'));
  if (!worked) return;
  const child = spawn(process.execPath, [path.join(__dirname, 'lib', 'summary.js'), root], {
    detached: true,
    stdio: 'ignore',
    env: rt.senderEnv(),
  });
  child.unref();
});
