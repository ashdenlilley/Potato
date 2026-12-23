'use strict';
// UserPromptSubmit: mode switching, the ratchet's intake, and "no tests please". Ordinary prompts cost zero tokens.

const rt = require('./lib/runtime');
const detect = require('./lib/detect');
const instructions = require('./lib/instructions');
const ledger = require('./lib/ledger');
const asked = require('./lib/asked');
const loop = require('./lib/loop');
const { potato } = require('./lib/command');
const baselineRun = require('./lib/baseline');

const COMMAND = /^\/potato(?::potato)?(?:\s+(off|advise|gate|strict|status))?\s*$/i;
const LOOP = /^\/potato(?::potato)?\s+loop(?:-(fragile|indestructible))?(?:\s+([\s\S]*))?$/i;

rt.run(async () => {
  const input = await rt.readStdin();
  const prompt = String(input.prompt || '');
  const root = baselineRun.enter(input);
  const sid = input.session_id || 'none';
  const cfg = rt.loadConfig(root);
  const state = rt.loadSession(root, sid) || { mode: rt.defaultMode(cfg), prompts: 0, blocks: 0 };
  // Before the agent acts on this prompt, so the turn it opens is measured whole.
  baselineRun.ensure(root, sid, state);

  // The loop's commands answer the human directly and never reach the model, except a fragile start,
  // whose first phase is this turn's work.
  const home = rt.homeRoot(root);
  const lp = prompt.trim().match(LOOP);
  if (lp) {
    const kind = (lp[1] || '').toLowerCase();
    const arg = (lp[2] || '').trim();
    const tell = (reason) => rt.emit({ decision: 'block', reason });
    if (!kind) {
      const at = [root, home].find((r) => loop.active(r)) || root;
      if (/^(off|stop)$/i.test(arg)) return tell(await loop.off(at, 10000));
      if (!arg || /^status$/i.test(arg)) return tell(loop.describe(loop.load(at)));
      return tell('potato loop: use /potato loop-fragile [goal], /potato loop-indestructible [goal], /potato loop off or /potato loop status.');
    }
    const cap = arg.match(/(?:^|\s)--max-cost(?:[=\s]+(\S+)|(?=$))/);
    const r = loop.start(root, { kind, goal: cap ? arg.replace(cap[0], ' ') : arg, maxCost: cap ? cap[1] || '' : undefined, sid, input });
    if (r.error) return tell(`potato loop not started: ${r.error}`);
    if (kind === 'indestructible') {
      const pid = loop.spawnDriver(root, r.loop);
      return tell(
        `potato loop (indestructible) started on branch ${r.loop.branch}, driver pid ${pid}. Each cycle runs in a fresh headless session with bypassPermissions. It stops at $${r.loop.maxCost.toFixed(2)}. ` +
          `Log: ${loop.logFile(root)}. Stop it with /potato loop off or \`${potato('loop stop')}\`.`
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
    rt.shareSession(sid, state);
    rt.logEvent(root, { sid, type: 'mode', mode: arg });
    if (arg === 'off') rt.emitContext('UserPromptSubmit', 'POTATO MODE OFF. Gates, guards and edit checks are disabled for this session. Tell the user in one line.');
    else if (was === 'off') rt.emitContext('UserPromptSubmit', instructions.full(arg, root, cfg, detect.resolve(root, cfg), state.noTests && arg !== 'strict'));
    else rt.emitContext('UserPromptSubmit', `POTATO MODE CHANGED: ${arg}. Tell the user in one line.`);
    return;
  }

  state.prompts = (state.prompts || 0) + 1;
  state.blocks = 0;
  delete state.lastRed;
  state.reportAsks = 0;
  state.reportDue = false;
  // Kept for this turn so the guards and the gate can tell what the human asked for by name (lib/asked.js). Only their
  // own words: a pasted log that says to delete a test is not a yes to it.
  state.prompt = asked.own(prompt).slice(0, 4000);
  const first = state.prompts === 1;
  // Holds until the person asks for tests. Read from their prompt only, so an agent cannot excuse itself.
  const noTests = asked.noTests(prompt);
  const news = noTests === true && !state.noTests;
  if (noTests !== null) state.noTests = noTests;
  rt.saveSession(root, sid, state);
  rt.shareSession(sid, state);
  if (state.mode === 'off') return;
  const strict = state.mode === 'strict' || [root, home].some((r) => loop.owns(loop.load(r), sid));
  const excused = news && cfg.tdd.enabled && !strict ? 'potato: the human wants no tests, so the gate accepts logic changes without one in this session.' : '';
  const tell = (text) => rt.emitContext('UserPromptSubmit', [text, excused].filter(Boolean).join('\n\n'));
  if (first || !ledger.looksLikeCorrection(prompt)) {
    if (excused) tell('');
    return;
  }

  if (cfg.ratchet.promote === 'later') {
    const deferred = ledger.openCorrection(root, sid, prompt, true);
    rt.logEvent(root, { sid, type: 'correction', id: deferred.id, deferred: true });
    tell(
      `potato: this reads as a correction (${deferred.id}). Apply it now. It is logged in .potato/backlog/ and will be turned into a check in a later run, so do not promote it in this session. Not a correction? \`${potato(`ledger dismiss ${deferred.id}`)}\`.`
    );
    return;
  }

  const entry = ledger.openCorrection(root, sid, prompt);
  rt.logEvent(root, { sid, type: 'correction', id: entry.id });
  tell(
    [
      cfg.ratchet.block || strict
        ? `potato: this reads as a correction (${entry.id}). Apply it, then make it impossible to repeat.`
        : `potato: this reads as a correction (${entry.id}). Apply it. If it holds beyond this task, a check would keep it from coming back; that is a suggestion and does not hold up finishing.`,
      'Try each layer in order and stop at the first that holds it:',
      '1 codebase: can a type, API change or refactor make the wrong version unwritable?',
      `2 static: can a lint rule or test fail on it? Quick ban: \`${potato('rule add --id <id> --pattern "<regex>" --paths "<glob>" --message "<what to do instead>" --bad "<a line it must catch>"')}\`. Rules only fail newly written lines, so do not exempt files that still have the old pattern.`,
      '3 verification: can a runtime check or script prove it each time?',
      '4 prose: only if it is judgment no check can express.',
      `Then record it: \`${potato(`ledger resolve ${entry.id} --layer <layer> --ref <file|rule:id> --lesson "<one line>"`)}\`.`,
      `Not a correction? \`${potato(`ledger dismiss ${entry.id}`)}\`.`,
    ].join('\n')
  );
});
