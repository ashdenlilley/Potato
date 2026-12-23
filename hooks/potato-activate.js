'use strict';
// SessionStart: set the mode, record the baseline the gate measures against, inject the loop.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const rt = require('./lib/runtime');
const git = require('./lib/git');
const detect = require('./lib/detect');
const instructions = require('./lib/instructions');
const loop = require('./lib/loop');
const map = require('./lib/map');
const rules = require('./lib/rules');
const { enter } = require('./lib/baseline');

rt.run(async () => {
  const input = await rt.readStdin();
  const root = enter(input);
  const sid = input.session_id || 'none';
  const cfg = rt.loadConfig(root);
  const prior = rt.loadSession(root, sid);
  const keep = prior && ['compact', 'resume', 'fork'].includes(input.source);
  const mode = keep ? prior.mode : rt.defaultMode(cfg);

  const state = keep
    ? prior
    : {
        mode,
        home: prior ? prior.home : undefined,
        startedAt: new Date().toISOString(),
        // A resumed or forked conversation already has history, so its first prompt can be a correction.
        prompts: ['resume', 'fork'].includes(input.source) ? 1 : 0,
        blocks: 0,
        reviewAsked: false,
        watched: true, // every command from here on is noted (lib/others.js)
        baseline: { head: git.head(root), ...git.uncommitted(root) },
        lastGreen: git.fingerprint(root, []),
      };
  rt.saveSession(root, sid, state);
  // Only the page, so that a command run outside a hook can name it. Whether publishing is on is never copied:
  // a copy would outlive the user turning it off.
  rt.writeJson(path.join(rt.stateDir(root), 'notion.json'), { page: rt.userOption('notion_page') });

  rt.lock(path.join(rt.configDir(), 'potato'), 0o700);
  for (const dir of rt.stateDirs(root)) {
    rt.lockState(dir);
    for (const d of ['sessions', 'open', 'logs']) rt.prune(path.join(dir, d), 14);
    rt.pruneEvents(dir, 90); // the project summary counts these, so they outlive the sessions they came from
  }

  // A stable path for the user's statusLine setting that survives plugin updates.
  const launcher = path.join(rt.configDir(), 'potato', 'statusline.js');
  const body = `try { require(${JSON.stringify(path.join(__dirname, 'potato-statusline.js'))}); } catch { process.exit(0); }\n`;
  if (!fs.existsSync(launcher) || fs.readFileSync(launcher, 'utf8') !== body) {
    rt.writePrivate(launcher, body);
  }

  if (mode === 'off') return;
  // "Only block on what this session broke" needs to know what was broken before it. Find out in the
  // background, so session start is not held up by the test suite.
  if (cfg.gate.preexisting === 'report' && !keep) {
    const child = spawn(process.execPath, [path.join(__dirname, 'lib', 'baseline.js'), root, sid], { detached: true, stdio: 'ignore', env: process.env });
    child.unref();
  }
  const plan = detect.resolve(root, cfg);
  const looping = [root, rt.homeRoot(root)].some((r) => loop.owns(loop.load(r), sid));
  let text = instructions.full(mode, root, cfg, plan, looping || (state.noTests && mode !== 'strict'));
  if (cfg.map.enabled && process.env.POTATO_MAP !== '0') {
    const m = map.build(root, { maxLines: cfg.map.maxLines });
    if (m) text += `\n\n${m}`;
  }
  if (keep && input.source === 'compact') {
    const facts = instructions.carried(root, sid, state);
    if (facts) text += `\n\nCarried across compaction by potato (read from disk, not from the summary):\n${facts}`;
  }
  const none = `potato: no lint, type or test command was found, so ${rules.loadRules(root).rules.length ? "only potato's own rules will be checked" : 'nothing will be verified'}. /potato:init sets them up.`;
  rt.emit({ ...(plan.checks.length || keep ? {} : { systemMessage: none }), hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } });
});
