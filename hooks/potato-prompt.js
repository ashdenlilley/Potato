'use strict';
// UserPromptSubmit: mode switching, the ratchet's intake, and the test-first reminder. With tdd.enabled false,
// ordinary prompts cost zero tokens.

const rt = require('./lib/runtime');
const detect = require('./lib/detect');
const instructions = require('./lib/instructions');
const ledger = require('./lib/ledger');
const loop = require('./lib/loop');
const { potato } = require('./lib/command');
const baselineRun = require('./lib/baseline');

const COMMAND = /^\/potato(?::potato)?(?:\s+(off|advise|gate|strict|status))?\s*$/i;
const LOOP = /^\/potato(?::potato)?\s+loop(?:-(fragile|indestructible))?(?:\s+([\s\S]*))?$/i;
// Said before the agent explores: the seams have to be settled while changing them is still free.
// Waiting for a yes is opt-in (tdd.confirm), because it stops a session nobody is watching.
const reminder = (confirm) =>
  'potato tdd: if this prompt asks for a change in behaviour, name the seams you will test at before anything else (the public interfaces, one line each on what a test there catches and what it misses) ' +
  (confirm ? 'and get the human\'s yes; with nobody to ask, state them and go on. ' : 'and carry on; do not wait for an answer. ') +
  `Then one slice at a time: one failing test at ${confirm ? 'an agreed' : 'a named'} seam, seen to fail, then only the code that passes it. No refactoring until review. ` +
  'The gate refuses a logic change that comes with no test change. The potato:tdd skill says what a good test is.';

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
      const cur = loop.active(at);
      if (/^(off|stop)$/i.test(arg)) {
        if (!cur) return tell('potato loop: none is running.');
        loop.stop(at, cur);
        return tell(`potato loop stopped in cycle ${cur.cycle} (${cur.phase}). ${cur.kind === 'indestructible' ? 'The session it is running finishes its turn and is not continued. ' : ''}The work is on branch ${cur.branch}.`);
      }
      if (!arg || /^status$/i.test(arg)) return tell(loop.describe(loop.load(at)));
      return tell('potato loop: use /potato loop-fragile [goal], /potato loop-indestructible [goal], /potato loop off or /potato loop status.');
    }
    const r = loop.start(root, { kind, goal: arg, sid, input });
    if (r.error) return tell(`potato loop not started: ${r.error}`);
    if (kind === 'indestructible') {
      const pid = loop.spawnDriver(root);
      return tell(
        `potato loop (indestructible) started on branch ${r.loop.branch}, driver pid ${pid}. Each cycle runs in a fresh headless session with bypassPermissions. ` +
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
  rt.shareSession(sid, state);
  if (state.mode === 'off') return;
  // A loop settles its seams in its own phases, which carry the same rules.
  const tdd = cfg.tdd.enabled && ![root, home].some((r) => loop.owns(loop.load(r), sid)) ? reminder(cfg.tdd.confirm) : '';
  const tell = (text) => rt.emitContext('UserPromptSubmit', [text, tdd].filter(Boolean).join('\n\n'));
  if (first || !ledger.looksLikeCorrection(prompt)) {
    if (tdd) tell('');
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
      `potato: this reads as a correction (${entry.id}). Apply it, then make it impossible to repeat.`,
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
