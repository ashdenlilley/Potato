'use strict';
// UserPromptSubmit: mode switching, and the ratchet's intake. Ordinary prompts cost zero tokens.

const rt = require('./lib/runtime');
const detect = require('./lib/detect');
const instructions = require('./lib/instructions');
const ledger = require('./lib/ledger');
const loop = require('./lib/loop');

const COMMAND = /^\/potato(?::potato)?(?:\s+(off|advise|gate|strict|status))?\s*$/i;
const LOOP = /^\/potato(?::potato)?\s+loop(?:-(fragile|indestructible))?(?:\s+([\s\S]*))?$/i;

rt.run(async () => {
  const input = await rt.readStdin();
  const prompt = String(input.prompt || '');
  const root = rt.findRoot(input.cwd);
  const sid = input.session_id || 'none';
  const cfg = rt.loadConfig(root);
  const state = rt.loadSession(root, sid) || { mode: rt.defaultMode(cfg), prompts: 0, blocks: 0 };

  // The loop's commands answer the human directly and never reach the model, except a fragile start,
  // whose first phase is this turn's work.
  const lp = prompt.trim().match(LOOP);
  if (lp) {
    const kind = (lp[1] || '').toLowerCase();
    const arg = (lp[2] || '').trim();
    const tell = (reason) => rt.emit({ decision: 'block', reason });
    if (!kind) {
      const cur = loop.active(root);
      if (/^(off|stop)$/i.test(arg)) {
        if (!cur) return tell('potato loop: none is running.');
        loop.end(root, cur, 'stopped by the human');
        return tell(`potato loop stopped in cycle ${cur.cycle} (${cur.phase}). ${cur.kind === 'indestructible' ? 'The session it is running finishes its turn and is not continued. ' : ''}The work is on branch ${cur.branch}.`);
      }
      if (!arg || /^status$/i.test(arg)) return tell(loop.describe(loop.load(root)));
      return tell('potato loop: use /potato loop-fragile [goal], /potato loop-indestructible [goal], /potato loop off or /potato loop status.');
    }
    const r = loop.start(root, { kind, goal: arg, sid, input });
    if (r.error) return tell(`potato loop not started: ${r.error}`);
    if (kind === 'indestructible') {
      const pid = loop.spawnDriver(root);
      return tell(
        `potato loop (indestructible) started on branch ${r.loop.branch}, driver pid ${pid}. Each cycle runs in a fresh headless session with bypassPermissions. ` +
          `Log: ${loop.logFile(root)}. Stop it with /potato loop off or \`potato loop stop\`.`
      );
    }
    rt.emitContext('UserPromptSubmit', `POTATO LOOP STARTED (fragile) on branch ${r.loop.branch}. Tell the human in one line that it runs until /potato loop off, then begin.\n\n${loop.prompt(r.loop)}`);
    return;
  }

  const cmd = prompt.trim().match(COMMAND);
  if (cmd) {
    const arg = (cmd[1] || 'status').toLowerCase();
    if (arg === 'status') {
      rt.emitContext(
        'UserPromptSubmit',
        `POTATO MODE ACTIVE: ${state.mode}.\n${instructions.status(root, cfg, detect.resolve(root, cfg))}\nReport this status to the user in a few lines.`
      );
      return;
    }
    const was = state.mode;
    state.mode = arg;
    state.blocks = 0;
    delete state.releasedAt;
    delete state.advisedAt;
    rt.saveSession(root, sid, state);
    rt.logEvent(root, { sid, type: 'mode', mode: arg });
    if (arg === 'off') rt.emitContext('UserPromptSubmit', 'POTATO MODE OFF. Gates, guards and edit checks are disabled for this session. Tell the user in one line.');
    else if (was === 'off') rt.emitContext('UserPromptSubmit', instructions.full(arg, root, cfg, detect.resolve(root, cfg)));
    else rt.emitContext('UserPromptSubmit', `POTATO MODE CHANGED: ${arg}. Tell the user in one line.`);
    return;
  }

  state.prompts = (state.prompts || 0) + 1;
  state.blocks = 0;
  delete state.lastRed;
  state.reportAsks = 0;
  state.reportDue = false;
  // Kept for this turn so the guards can tell what the human asked for by name (lib/asked.js).
  state.prompt = prompt.slice(0, 4000);
  const first = state.prompts === 1;
  rt.saveSession(root, sid, state);
  if (state.mode === 'off' || first || !ledger.looksLikeCorrection(prompt)) return;

  if (cfg.ratchet.promote === 'later') {
    const deferred = ledger.openCorrection(root, sid, prompt, true);
    rt.logEvent(root, { sid, type: 'correction', id: deferred.id, deferred: true });
    rt.emitContext(
      'UserPromptSubmit',
      `potato: this reads as a correction (${deferred.id}). Apply it now. It is logged in .potato/backlog/ and will be turned into a check in a later run, so do not promote it in this session. Not a correction? \`potato ledger dismiss ${deferred.id}\`.`
    );
    return;
  }

  const entry = ledger.openCorrection(root, sid, prompt);
  rt.logEvent(root, { sid, type: 'correction', id: entry.id });
  rt.emitContext(
    'UserPromptSubmit',
    [
      `potato: this reads as a correction (${entry.id}). Apply it, then make it impossible to repeat.`,
      'Try each layer in order and stop at the first that holds it:',
      '1 codebase: can a type, API change or refactor make the wrong version unwritable?',
      '2 static: can a lint rule or test fail on it? Quick ban: `potato rule add --id <id> --pattern "<regex>" --paths "<glob>" --message "<what to do instead>" --bad "<a line it must catch>"`. Rules only fail newly written lines, so do not exempt files that still have the old pattern.',
      '3 verification: can a runtime check or script prove it each time?',
      '4 prose: only if it is judgment no check can express.',
      `Then record it: \`potato ledger resolve ${entry.id} --layer <layer> --ref <file|rule:id> --lesson "<one line>"\`.`,
      `Not a correction? \`potato ledger dismiss ${entry.id}\`.`,
    ].join('\n')
  );
});
