'use strict';
// SessionEnd: if the user opted in, publish the project summary to Notion.
// SessionEnd has a ~1.5s budget, so the upload runs detached and this hook returns at once.

const path = require('path');
const { spawn } = require('child_process');
const rt = require('./lib/runtime');
const loop = require('./lib/loop');

rt.run(async () => {
  const input = await rt.readStdin(500);
  const root = rt.findRoot(input.cwd);
  const sid = input.session_id || 'none';
  // A fragile loop lives in its session; once that ends (or is cleared) nothing would ever continue it.
  const lp = loop.active(root);
  if (lp && lp.kind === 'fragile' && lp.owner === sid) loop.end(root, lp, `its session ended (${input.reason || 'exit'})`);
  const enabled = /^(true|1|yes|on)$/i.test(rt.userOption('notion_summaries'));
  if (!enabled || !rt.userOption('notion_token') || !rt.userOption('notion_page')) return;
  const worked = rt.readEvents(root).some((e) => e.sid === sid && (e.type === 'gate' || e.type === 'correction'));
  if (!worked) return;
  const child = spawn(process.execPath, [path.join(__dirname, 'lib', 'summary.js'), root], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.unref();
});
