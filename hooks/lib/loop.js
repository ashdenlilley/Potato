'use strict';
// The loop: research, challenge, build, audit, commit, and round again with nobody in between.
// With tdd on, a seams phase comes first: where the work will be tested is settled before what the work is.
// The Stop hook drives it. A phase is done when its note exists and, for the two reviews, when the independent
// subagent ran; until then the agent is handed the phase again instead of being let go.
// "fragile" runs every cycle in the session that started it. "indestructible" is a driver (`potato loop run`)
// that starts a fresh headless session per cycle, so context never fills and a crashed session is retried.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const rt = require('./runtime');
const git = require('./git');
const { CLI, potato } = require('./command');
const { killFamily, family, running, startedAt } = require('./tree');

const WINDOWS = process.platform === 'win32';

const PHASES = ['research', 'challenge', 'build', 'audit'];
// Seams is phase 0 in the notes, so the four notes every loop writes keep their numbers whether tdd is on or off.
const phasesOf = (loop) => (loop.tdd ? ['seams', ...PHASES] : PHASES);
const RED_LINE = /(^|\n)[\s>*#_-]*Red[*_]*\s*:/i;
const NOTHING = /^\s*#*\s*NOTHING WORTH DOING\b/i;
const NONE_SURVIVES = /^\s*#*\s*NOTHING SURVIVES\b/i;
const AGENT = { challenge: 'adversary', audit: 'reviewer' };
const MAX_NUDGES = 3;
const MAX_EMPTY = 3;
const SESSION_MS = 4 * 3600 * 1000;
const MAX_FAILURES = 5;

const POLL_MS = 500; // how soon a running session is ended after a stop
const KILL_MS = 10000; // how long a killed session may take to go before it is reported as still running
const MIN_BUDGET = 0.01;

const file = (root) => path.join(rt.stateDir(root), 'loop.json');
const logFile = (root) => path.join(rt.stateDir(root), 'loop.log');
// A human stop is its own file, which nothing but a stop writes. loop.json is rewritten by the hook and the
// driver, and a write that read the state just before the stop would otherwise bring the loop back.
const stopFile = (root) => path.join(rt.stateDir(root), 'loop.stop');
// The session the driver is running. Written by the driver only, so it does not race with the hook over loop.json.
// Found without a live driver, it says that a session was left running and what it may have cost.
const sessionFile = (root) => path.join(rt.stateDir(root), 'loop.session');
const save = (root, loop) => rt.writeJson(file(root), loop);

function stopRequested(root, id) {
  try {
    return fs.readFileSync(stopFile(root), 'utf8').trim() === id;
  } catch {
    return false;
  }
}

function load(root) {
  const loop = rt.readJson(file(root), null);
  if (loop && loop.active && stopRequested(root, loop.id)) {
    loop.active = false;
    loop.ended = { reason: 'stopped by the human', at: Date.now() };
  }
  return loop;
}
const pad = (n) => String(n).padStart(3, '0');

function noteRel(cycle, phase) {
  return `.potato/loop/${pad(cycle)}/${PHASES.indexOf(phase) + 1}-${phase}.md`;
}

function readNote(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return '';
  }
}

function active(root) {
  const loop = load(root);
  return loop && loop.active ? loop : null;
}

// Whether the session this hook runs in is the one the loop drives.
function owns(loop, sid) {
  if (!loop || !loop.active) return false;
  return loop.kind === 'fragile' ? loop.owner === sid : process.env.POTATO_LOOP === loop.id;
}

// Where in the transcript the current phase began, so "did the subagent run" only counts this phase.
function markAt(input) {
  const t = input && input.transcript_path;
  if (!t) return null;
  try {
    return { transcript: t, offset: fs.statSync(t).size };
  } catch {
    return { transcript: t, offset: 0 };
  }
}

function ranAgent(input, loop, agent) {
  const t = input.transcript_path;
  if (!t) return true; // nothing to read, so nothing to hold the agent to
  let text;
  try {
    const from = loop.mark && loop.mark.transcript === t ? loop.mark.offset : 0;
    text = fs.readFileSync(t).subarray(from).toString('utf8');
  } catch {
    return true;
  }
  return new RegExp(`"subagent_type"\\s*:\\s*"(potato:)?${agent}"`).test(text);
}

// A cost setting as a number, or 0 for one that caps nothing.
function dollars(v) {
  const n = Number(String(v === undefined || v === null ? '' : v).replace(/^\$/, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const badCost = (v) => `--max-cost needs an amount in US dollars, such as --max-cost 20, not "${v}".`;

// The config is read again each round, but it can only lower the cap a loop was started with.
const capOf = (cfg, loop) => Math.min(...[loop.maxCost, dollars(cfg.loop.maxCost)].filter(Boolean));
// Rounded down to the cent, which is what the session is given.
const remaining = (cfg, loop) => Math.floor((capOf(cfg, loop) - (loop.costUsd || 0)) * 100 + 1e-6) / 100;
const spent = (cfg, loop) => `spent ${usd(loop.costUsd || 0)} of loop.maxCost (${usd(capOf(cfg, loop))})`;

const UNGATED = ['off', 'advise'];
const ungated = (mode) => `potato's mode is "${mode}", so nothing would hold back a session that has no permission prompts. The indestructible loop needs "mode": "gate" or "strict" in .potato/config.json (POTATO_MODE, when set, wins)`;

// Why a loop with no permission prompts must not run on these settings, or null.
function refusal(cfg, cap) {
  const mode = rt.defaultMode(cfg);
  if (UNGATED.includes(mode)) return ungated(mode);
  if (cap) return null;
  return (
    'the indestructible loop runs with no permission prompts and nobody watching, so it needs a cost cap, in US dollars. ' +
    'Set "loop": { "maxCost": 20 } in .potato/config.json and commit it, or give the cap for this loop only: `/potato loop-indestructible --max-cost 20 <goal>`' +
    ` (from a shell, \`${potato('loop run --max-cost 20')}\`). 20 is only an example; the amount is yours to choose`
  );
}

function start(root, opts) {
  if (!git.isRepo(root)) return { error: 'the loop commits every cycle, so it needs a git repository.' };
  // Checked before the branch is made: nobody watches the loop, so it must not start on settings it cannot read.
  const cfg = rt.loadConfig(root);
  const unread = cfg.error;
  if (unread) return { error: `${unread}. Fix it first: the loop runs unattended on these settings, its caps among them.` };
  const cur = active(root);
  if (cur) return { error: `a ${cur.kind} loop is already running (cycle ${cur.cycle}, ${cur.phase}). End it with /potato loop off first.` };
  const unattended = opts.kind === 'indestructible';
  const given = opts.maxCost !== undefined;
  if (given && !unattended) return { error: '--max-cost is for the indestructible loop only; what a fragile loop costs is not measured.' };
  if (given && !dollars(opts.maxCost)) return { error: badCost(opts.maxCost) };
  const maxCost = dollars(opts.maxCost) || dollars(cfg.loop.maxCost);
  const no = unattended && refusal(cfg, maxCost);
  if (no) return { error: `${no}.` };
  // Just after a stop the last loop's session may still be working in this tree.
  const h = holder(root);
  if (h) return { error: `the last loop has not finished ending: ${busy(h)}` };
  // Every cycle commits the whole tree, so anything already in it would be committed under the loop's name.
  // The whole repository, not just root: a commit takes everything staged, wherever it is.
  const dirty = git.status(root, { whole: true }).map((c) => c.path);
  if (dirty.length) return { error: `commit or stash your changes first; each cycle commits the whole working tree (${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? ', …' : ''}).` };
  const branch = `potato/loop-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}`;
  const sw = spawnSync('git', ['switch', '-c', branch], { cwd: root, encoding: 'utf8' });
  if (sw.status !== 0) return { error: `could not create branch ${branch}: ${(sw.stderr || '').trim()}` };
  const loop = {
    id: crypto.randomBytes(6).toString('hex'),
    kind: opts.kind,
    goal: String(opts.goal || '').trim(),
    owner: opts.kind === 'fragile' ? opts.sid : null,
    active: true,
    branch,
    cycle: 1,
    // Fixed at the start: a loop does not gain or lose a phase halfway through a cycle.
    tdd: !!cfg.tdd.enabled,
    phase: cfg.tdd.enabled ? 'seams' : 'research',
    base: git.head(root),
    mark: markAt(opts.input),
    nudges: 0,
    redCycles: 0,
    emptyCycles: 0,
    costUsd: 0,
    ...(unattended ? { maxCost } : {}),
    startedAt: Date.now(),
  };
  save(root, loop);
  rt.logEvent(root, { sid: opts.sid, type: 'loop', event: 'start', kind: loop.kind, branch });
  return { loop };
}

function end(root, loop, reason) {
  loop.active = false;
  loop.ended = { reason, at: Date.now() };
  save(root, loop);
  rt.logEvent(root, { type: 'loop', event: 'end', cycle: loop.cycle, reason });
}

function stop(root, loop) {
  fs.mkdirSync(path.dirname(stopFile(root)), { recursive: true });
  fs.writeFileSync(stopFile(root), loop.id);
  end(root, loop, 'stopped by the human');
}

function describe(loop) {
  if (!loop) return 'potato loop: none has run in this project.';
  const assumed = loop.assumedUsd ? ` (${usd(loop.assumedUsd)} of it assumed, for sessions that ended without saying what they cost)` : '';
  const cost = loop.costUsd ? `, ${usd(loop.costUsd)} spent${assumed}` : '';
  if (!loop.active) return `potato loop: not running. The last (${loop.kind}) ended in cycle ${loop.cycle}: ${loop.ended ? loop.ended.reason : 'unknown'}${cost}. Branch ${loop.branch}.`;
  return `potato loop (${loop.kind}): cycle ${loop.cycle}, ${loop.phase}${cost}, on branch ${loop.branch}${loop.goal ? `. Goal: ${loop.goal}` : ''}. /potato loop off ends it.`;
}

// What the agent is told to do in the current phase.
function prompt(loop) {
  const note = noteRel(loop.cycle, loop.phase);
  const phases = phasesOf(loop);
  const seams = noteRel(loop.cycle, 'seams');
  const lines = [`potato loop (${loop.kind}), cycle ${loop.cycle}, phase ${phases.indexOf(loop.phase) + 1} of ${phases.length}: ${loop.phase}. Nobody is watching; do not ask the human anything.`];
  if (loop.phase === 'seams') {
    lines.push(
      loop.goal
        ? `Goal: ${loop.goal}\nBefore any research, name the seams this goal will be tested at: the public interfaces where its behaviour shows without reaching inside.`
        : 'No goal was given. Before any research, map the seams this repository is tested at: its public interfaces (commands, exported functions, endpoints, hook input and output) and where the tests of each live.'
    );
    if (loop.cycle > 1) lines.push(`Start from ${noteRel(loop.cycle - 1, 'seams')} and change only what the last cycle moved.`);
    lines.push(
      'Do not change code in this phase.',
      `Write ${note}: one line per seam, with what a test there catches, what it misses and where its tests live. Research has to propose a change that can be tested at one of them, and the adversary confirms them before any test is written.`
    );
  } else if (loop.phase === 'research') {
    lines.push(
      loop.goal
        ? `Goal: ${loop.goal}`
        : 'No goal was given: find the most valuable change to this repository (a defect, a missing check, a gap its users would notice), judged from its code, tests, docs and history.'
    );
    if (loop.cycle > 1)
      lines.push(`Read the notes of earlier cycles in .potato/loop/ first, newest first: what they built, what the audits left, and what challenges refuted. Do not propose a refuted idea again.`);
    if (loop.carry) lines.push(loop.carry);
    if (loop.tdd) lines.push(`The change must be testable at a seam in ${seams}: name the seam and the first failing test in the note.`);
    lines.push(
      'Do not change code in this phase.',
      `Write ${note}: a title line, the one problem or feature this cycle takes on, the evidence (path:line), the change you propose and how it will be verified. One cycle's worth, no more.`,
      `If nothing is worth doing (${loop.goal ? 'the goal is met, or ' : ''}no change would be worth its risk), make the first line NOTHING WORTH DOING and say why: the loop then ends.`
    );
  } else if (loop.phase === 'challenge') {
    lines.push(
      `Launch the potato:adversary subagent on ${noteRel(loop.cycle, 'research')}. It tries to refute the findings against the code.`,
      ...(loop.tdd ? [`Give it ${seams} too. It confirms or rejects each seam the plan tests at, because no human will; a rejected seam is replaced in the surviving plan.`] : []),
      'Do not change code in this phase.',
      `Write ${note}: each objection, whether it held, and the plan that survives. If nothing survives, make the first line NOTHING SURVIVES: the next cycle researches again.`
    );
  } else if (loop.phase === 'build') {
    lines.push(`Implement the plan in ${noteRel(loop.cycle, 'challenge')}: the smallest complete change, with a test for anything with logic.`);
    if (loop.tdd)
      lines.push(
        'Red before green, one slice at a time: one failing test at a confirmed seam, run it and see it fail, then only the code that passes it. Refactoring waits for the audit.',
        `Write ${note}: what changed and what you ran to verify it, with a \`Red:\` line for each slice naming the test and the failure you saw before the fix.`
      );
    else lines.push(`Write ${note}: what changed and what you ran to verify it.`);
  } else {
    lines.push(
      `Launch the potato:reviewer subagent on this cycle's change: \`git diff ${String(loop.base || 'HEAD').slice(0, 12)}\` plus untracked files. Fix every blocker it reports.`,
      `Write ${note}: its findings, what you fixed, and what is left for the next cycle.`
    );
  }
  lines.push(loop.phase === 'audit' ? 'Then stop: the cycle is committed.' : loop.phase === 'build' ? 'Then stop: the gate runs.' : 'Then stop.');
  return lines.join('\n');
}

// The working tree goes into one commit per cycle, on the loop's branch. Never pushed. Cache directories are
// left out, the same ones `git.status` leaves out when start() checks the tree is clean.
function commitCycle(root, loop, suffix) {
  const title =
    readNote(root, noteRel(loop.cycle, 'research'))
      .split('\n')
      .map((l) => l.replace(/^[\s#]+/, '').replace(/^cycle\s*\d+\s*[:.-]\s*/i, '').trim())
      .find(Boolean) || 'no research note';
  const add = spawnSync('git', ['add', '-A', '--', '.', ...git.CACHE_DIRS.map((d) => `:(glob,exclude)**/${d}/**`)], { cwd: root, encoding: 'utf8' });
  if (add.status !== 0) return { ok: false, out: add.stderr };
  if (spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: root }).status === 0) return { ok: true };
  const c = spawnSync('git', ['commit', '-q', '-m', `potato loop cycle ${loop.cycle}${suffix}: ${title.slice(0, 72)}`], { cwd: root, encoding: 'utf8' });
  return { ok: c.status === 0, out: `${c.stdout || ''}${c.stderr || ''}`.trim() };
}

function nextCycle(root, loop, input) {
  loop.cycle += 1;
  loop.phase = phasesOf(loop)[0];
  loop.base = git.head(root);
  loop.mark = markAt(input);
  loop.nudges = 0;
}

// Stop hook, after the gate. `res` is the gate's outcome: { kind, out, detail }. Returns what the hook prints.
function afterGate(root, sid, cfg, input, res) {
  const loop = load(root);
  if (!owns(loop, sid)) return res.out;
  // Checked here too: the session's settings can set a mode the driver does not see.
  const mode = [(rt.loadSession(root, sid) || {}).mode, rt.defaultMode(cfg)].find((m) => UNGATED.includes(m));
  if (loop.kind === 'indestructible' && mode) {
    end(root, loop, ungated(mode));
    return { systemMessage: `potato loop ended in cycle ${loop.cycle}: ${ungated(mode)}.` };
  }
  if (res.kind === 'red') return res.out; // the gate is holding the agent; the phase waits for green
  if (res.kind === 'waiting') return res.out; // an agent of this phase is still at work, and its end starts another turn

  const cycleNow = loop.cycle;
  const said = res.out && res.out.systemMessage;
  const letGo = (why) => ({ systemMessage: [said, why].filter(Boolean).join('\n') });
  // The human may have stopped the loop while this hook ran (a commit can take a while). Never write over that.
  const live = () => {
    const now = load(root);
    return !!now && now.active && now.id === loop.id;
  };
  const stopped = () => letGo(`potato loop: stopped by the human in cycle ${cycleNow}.`);
  const keep = (reason) => {
    if (!live()) return stopped();
    save(root, loop);
    return { ...(said ? { systemMessage: said } : {}), decision: 'block', reason: res.detail ? `${res.detail}\n\n${reason}` : reason };
  };
  const finish = (why) => {
    if (!live()) return stopped();
    end(root, loop, why);
    return letGo(`potato loop ended in cycle ${loop.cycle}: ${why}. The work is on branch ${loop.branch}.`);
  };
  // Between cycles a fragile loop carries on in this session; an indestructible one lets the session end and
  // the driver starts the next cycle in a fresh one.
  const roundAgain = () => {
    if (loop.kind === 'fragile') return keep(prompt(loop));
    if (!live()) return stopped();
    save(root, loop);
    return letGo(`potato loop: cycle ${loop.cycle - 1} done; the driver starts cycle ${loop.cycle} in a fresh session.`);
  };
  // Each cycle ends one of three ways: green, red or empty. The "in a row" counts are of that one kind, so a
  // cycle of either other kind resets them. A red cycle is committed as it was, marked, and counted: red must
  // not build on red for long.
  const endRed = (why) => {
    loop.redCycles = (loop.redCycles || 0) + 1;
    loop.emptyCycles = 0;
    const c = commitCycle(root, loop, ' (gate red)');
    if (!c.ok) return finish(`committing the red cycle failed: ${c.out}`);
    if (cfg.loop.maxRedCycles > 0 && loop.redCycles >= cfg.loop.maxRedCycles) return finish(`the gate was red at the end of ${loop.redCycles} cycle(s) in a row`);
    nextCycle(root, loop, input);
    loop.carry = `${why} That work is committed as it was. Getting the gate green comes before anything else.`;
    return roundAgain();
  };

  if (res.kind === 'released') return endRed('The gate was released red in the last cycle.');
  // In advise mode red never blocks, so it is remembered until the gate is green again.
  if (res.kind === 'advised') loop.red = true;
  else if (res.kind === 'green') loop.red = false;

  const rel = noteRel(loop.cycle, loop.phase);
  const note = readNote(root, rel);
  const nudge = (why) => {
    loop.nudges = (loop.nudges || 0) + 1;
    if (loop.nudges > MAX_NUDGES) return finish(`the ${loop.phase} phase was still not done after ${MAX_NUDGES} reminders (${why})`);
    return keep(`potato loop: the ${loop.phase} phase is not done: ${why}.\n\n${prompt(loop)}`);
  };
  if (res.kind === 'moved') return nudge('files changed while the checks ran, so the gate has not passed on them');
  if (!note.trim()) return nudge(`${rel} is missing or empty`);
  if (loop.tdd && loop.phase === 'build' && !RED_LINE.test(note)) return nudge(`${rel} has no \`Red:\` line naming the failing run seen before the fix`);
  const agent = AGENT[loop.phase];
  if (agent && !ranAgent(input, loop, agent)) return nudge(`the potato:${agent} subagent has not run in this phase`);
  loop.nudges = 0;

  const RED_ADVISED = 'The gate was red (advise mode) at the end of the last cycle.';
  if (loop.phase === 'research' && NOTHING.test(note)) {
    commitCycle(root, loop, loop.red ? ' (gate red, nothing worth doing)' : ' (nothing worth doing)');
    return finish(`research found nothing worth doing${loop.red ? ', with the gate still red' : ''}`);
  }
  if (loop.phase === 'challenge' && NONE_SURVIVES.test(note)) {
    if (loop.red) return endRed(RED_ADVISED);
    commitCycle(root, loop, ' (nothing survived the challenge)');
    loop.emptyCycles = (loop.emptyCycles || 0) + 1;
    loop.redCycles = 0;
    delete loop.carry;
    if (loop.emptyCycles >= MAX_EMPTY) return finish(`nothing survived the challenge in ${MAX_EMPTY} cycles in a row`);
    nextCycle(root, loop, input);
    return roundAgain();
  }
  if (loop.phase !== 'audit') {
    loop.phase = phasesOf(loop)[phasesOf(loop).indexOf(loop.phase) + 1];
    loop.mark = markAt(input);
    return keep(prompt(loop));
  }

  if (loop.red) return endRed(RED_ADVISED);
  const c = commitCycle(root, loop, '');
  if (!c.ok) return nudge(`committing the cycle failed:\n${c.out}\nFix what it reports`);
  loop.redCycles = 0;
  loop.emptyCycles = 0;
  delete loop.carry;
  rt.logEvent(root, { sid, type: 'loop', event: 'cycle', cycle: loop.cycle });
  if (cfg.loop.maxCycles > 0 && loop.cycle >= cfg.loop.maxCycles) return finish(`reached loop.maxCycles (${cfg.loop.maxCycles})`);
  if (cfg.loop.maxCost > 0 && (loop.costUsd || 0) >= cfg.loop.maxCost) return finish(`spent $${loop.costUsd.toFixed(2)} of loop.maxCost`);
  nextCycle(root, loop, input);
  return roundAgain();
}

// --- The indestructible driver ---

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const usd = (n) => `$${n.toFixed(2)}`;
const markOf = (id) => `POTATO_LOOP=${id}`;

// Set by a signal to the driver; ends the session it is running, if any.
let interrupted = false;
let interrupt = null;

// One headless session on the current phase. A `.js` POTATO_CLAUDE is run with node (the tests' stand-in).
// The prompt goes in on stdin, so on Windows the command can go through the shell (npm installs claude as a
// .cmd, which cannot be spawned directly) without the prompt ever being parsed by cmd.exe.
// Resolves to { code, err, cost, halted, stuck }: cost is null when it is not known, stuck is the pid that would not end.
function session(root, loop, budget) {
  const bin = process.env.POTATO_CLAUDE || 'claude';
  const argv = ['-p', '--permission-mode', 'bypassPermissions', '--output-format', 'json', '--max-budget-usd', budget.toFixed(2)];
  const js = /\.js$/i.test(bin);
  const shell = !js && WINDOWS;
  const env = { ...process.env, POTATO_LOOP: loop.id };
  // A session started from inside Claude Code would otherwise be taken for a nested one.
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PROJECT_DIR']) delete env[k];
  // Leader of its own process group, so killTree can end the group.
  const opts = { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: !WINDOWS };
  const record = { loop: loop.id, budget };
  rt.writeJson(sessionFile(root), record);
  // Looked at after the record is there: whoever stops the loop now sees the record, or is seen here.
  if (interrupted || stopRequested(root, loop.id)) return Promise.resolve({ code: 0, cost: 0 });
  return new Promise((resolve) => {
    let out = '';
    let errOut = '';
    let child;
    try {
      // Through the shell the command is one string (Node deprecates an argument list with shell: true);
      // every argument is a fixed word or a number, so only the program's path needs quoting.
      if (shell) child = spawn([`"${bin}"`, ...argv].join(' '), { ...opts, shell: true });
      else child = js ? spawn(process.execPath, [bin, ...argv], opts) : spawn(bin, argv, opts);
    } catch (e) {
      resolve({ code: -1, cost: 0, err: e.message });
      return;
    }
    const alive = () => child.pid && child.exitCode === null && child.signalCode === null;
    let halted = false;
    let giveUp;
    let drain;
    const halt = () => {
      if (halted) return;
      halted = true;
      // Once the child has exited its pid may be another program's; only the mark is safe then.
      killFamily(alive() ? child.pid : null, markOf(loop.id));
      giveUp = setTimeout(() => done(child.exitCode), KILL_MS);
    };
    interrupt = halt;
    const timer = setTimeout(halt, SESSION_MS);
    const poll = setInterval(() => stopRequested(root, loop.id) && halt(), POLL_MS);
    let over = false;
    const done = (code, failed) => {
      if (over) return;
      over = true;
      interrupt = null;
      clearTimeout(timer);
      clearInterval(poll);
      clearTimeout(giveUp);
      clearTimeout(drain);
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      // A program that never started cost nothing. Anything else that did not say what it cost is unknown.
      let cost = failed && !child.pid ? 0 : null;
      for (const line of out.trim().split('\n').reverse()) {
        try {
          const r = JSON.parse(line);
          if (typeof r.total_cost_usd === 'number') {
            cost = r.total_cost_usd;
            break;
          }
        } catch {
          // not the result line
        }
      }
      resolve({ code, cost, stuck: alive() ? child.pid : null, halted, err: failed || (cost === null && errOut.trim().replace(/\s+/g, ' ').slice(0, 300)) || undefined });
    };
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (errOut = (errOut + d).slice(0, 2000)));
    child.on('error', (e) => done(-1, e.message));
    child.on('close', (code) => done(code));
    // Something it left in the background may hold its output open for good.
    child.on('exit', (code) => (drain = setTimeout(() => done(code), 2000)));
    child.stdin.on('error', () => {});
    child.stdin.end(prompt(loop));
    if (!child.pid) return;
    // The pid first: asking when it started takes a moment on Windows, and the driver may die in it.
    rt.writeJson(sessionFile(root), { ...record, pid: child.pid });
    rt.writeJson(sessionFile(root), { ...record, ...identity(child.pid) });
  });
}

// --- Which process is which ---

function here() {
  if (process.platform !== 'linux') return { platform: process.platform };
  const read = (f) => {
    try {
      return f();
    } catch {
      return '';
    }
  };
  return {
    platform: 'linux',
    host: os.hostname(),
    boot: read(() => fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()),
    ns: read(() => fs.readlinkSync('/proc/self/ns/pid')), // a container sees only its own processes
  };
}

const identity = (pid) => ({ pid, started: startedAt(pid), ...here() });

// Whether a record's pid means nothing here: it was written on another machine or in another container.
function foreign(rec) {
  const now = here();
  if (rec.platform && rec.platform !== now.platform) return true;
  if (rec.boot && rec.boot !== now.boot) return rec.host !== now.host;
  return Boolean(rec.ns && rec.boot === now.boot && rec.ns !== now.ns);
}

// Whether the process a record names still runs: true, false, or null when that cannot be told from here.
// Never judged by age: a sleeping machine ages every file on it.
function alive(rec) {
  if (!rec || !rec.pid || foreign(rec)) return null;
  if (rec.boot && rec.boot !== here().boot) return false; // restarted since
  const started = startedAt(rec.pid);
  if (started === '') return false;
  return started && rec.started ? started === rec.started : null;
}

// One driver per loop. Each driver that takes the lock creates loop.lock.<n>, one above the last, and the highest is
// the holder's. A dead driver's file is never removed to make way, only outnumbered: two that both find it dead
// then race to create the same file, and one of them wins. The last one is left behind when its driver ends.
function locks(root) {
  return fs
    .readdirSync(rt.stateDir(root))
    .map((name) => name.match(/^loop\.lock(?:\.(\d+))?$/)) // the bare name is what earlier versions wrote
    .filter(Boolean)
    .map((m) => ({ n: Number(m[1] || 0), file: path.join(rt.stateDir(root), m[0]) }))
    .sort((a, b) => b.n - a.n);
}

// The highest lock's number (0 when there is none), and its driver unless that is known to be dead.
function look(root) {
  let top;
  try {
    [top] = locks(root);
  } catch {
    // no state directory yet
  }
  if (!top) return { n: 0, driver: null };
  const read = rt.readJson(top.file, null);
  const rec = typeof read === 'number' ? { pid: read } : read || {}; // earlier versions wrote the bare pid
  const state = alive(rec);
  return { n: top.n, driver: state === false ? null : { pid: rec.pid, sure: state === true, local: Boolean(rec.pid) && !foreign(rec), file: top.file } };
}

const holder = (root) => look(root).driver;

const busy = (h) =>
  `a driver is already running this loop (pid ${h.pid || 'unknown'}); two would work the same tree at once.` +
  (h.sure ? '' : ` That cannot be checked from here: if you know it has ended, delete ${h.file}.`);

function takeLock(root) {
  fs.mkdirSync(rt.stateDir(root), { recursive: true });
  const me = JSON.stringify(identity(process.pid));
  for (let i = 0; i < 3; i++) {
    // One above the very lock that was found dead. Counting from a second look could step over a driver that came between.
    const seen = look(root);
    if (seen.driver) return busy(seen.driver);
    const n = seen.n + 1;
    const f = path.join(rt.stateDir(root), `loop.lock.${n}`);
    try {
      fs.writeFileSync(f, me, { flag: 'wx' });
    } catch (e) {
      if (e.code === 'EEXIST') continue;
      return `cannot take the driver lock ${f}: ${e.message}`;
    }
    const now = locks(root);
    // Another may have gone past this number and cleared it away between the look and the write.
    if (now[0].n !== n) {
      fs.rmSync(f, { force: true });
      continue;
    }
    for (const old of now.slice(1)) fs.rmSync(old.file, { force: true });
    return null;
  }
  return 'another driver took the lock at the same moment.';
}

// What is still running of a killed session, after giving it a moment to go. `top` returns its pid while that runs.
async function remains(top, mark) {
  for (const until = Date.now() + 5000; ; ) {
    const left = [top(), ...(WINDOWS ? [] : family(null, mark))].filter(Boolean);
    if (!left.length || Date.now() >= until) return [...new Set(left)];
    await sleep(100);
  }
}

// A session whose driver died goes on by itself. Ends it and counts it. Returns { error } if it cannot.
async function clearSession(root, loop) {
  const rec = rt.readJson(sessionFile(root), null);
  if (!rec) return {};
  const stuck = (pids) => ({ error: `a session left by an earlier driver could not be ended (still running: pid ${pids.join(', ')}). End it yourself, then delete ${sessionFile(root)}.` });
  const mark = markOf(rec.loop);
  const was = rec.pid ? alive(rec) : false;
  if (was === null) return stuck([rec.pid]);
  killFamily(was ? rec.pid : null, mark);
  const left = await remains(() => alive(rec) === true && rec.pid, mark);
  if (left.length) return stuck(left);
  // Unless its cost was already added by the driver that wrote the record.
  if (loop && loop.id === rec.loop && !rec.counted) count(root, loop, null, rec.budget);
  fs.rmSync(sessionFile(root), { force: true });
  return {};
}

// Adds what a session cost. One that did not say may have spent all it was allowed, so that is what counts.
function count(root, loop, cost, budget) {
  loop.costUsd = (loop.costUsd || 0) + (cost === null ? budget : cost);
  if (cost === null) loop.assumedUsd = (loop.assumedUsd || 0) + budget;
  save(root, loop);
}

// The human's stop: ends the loop, waits for the running session to be over, and says what became of it. A live driver
// ends its own session, because only it knows for certain that the pid is still its child's.
async function off(root, ms) {
  const until = Date.now() + ms;
  const cur = active(root);
  const had = fs.existsSync(sessionFile(root));
  const last = cur || (had && load(root)); // an earlier stop that could not be confirmed can be tried again
  if (!last) return 'potato loop: none is running.';
  if (cur) stop(root, cur);
  const say = (what) => `potato loop stopped in cycle ${last.cycle} (${last.phase}). ${what}The work is on branch ${last.branch}.`;
  if (last.kind !== 'indestructible') return say('');
  const h = holder(root);
  // Not only a driver known for sure: asking Windows when a process started can fail on a busy machine, yet a pid that
  // is gone is gone.
  while (h && h.local && running(h.pid) && Date.now() < until) await sleep(100);
  if (h && (!h.local || running(h.pid)))
    return say(
      `NOT CONFIRMED: its driver (pid ${h.pid || 'unknown'}) has not ended yet, so a session may still be running with no permission prompts. The driver looks for the stop twice a second and says in ${logFile(root)} when it is done. ` +
        `If it does not, end that process yourself and run \`${potato('loop stop')}\` again. `
    );
  const r = await clearSession(root, load(root));
  if (r.error) return say(`COULD NOT BE STOPPED: ${r.error} `);
  return say(had ? 'The session it was running has been ended, with what that session started. ' : 'No session was running. ');
}

// A read that fails while another process replaces the file is retried, never mistaken for "no loop":
// carrying on from a stale copy would roll back what the hook just wrote.
async function reload(root) {
  for (let i = 0; i < 20; i++) {
    const loop = load(root);
    if (loop || !fs.existsSync(file(root))) return loop;
    await sleep(100);
  }
  return null;
}

// Returns an error string when it cannot drive, otherwise runs until the loop ends.
async function drive(root, log, opts) {
  const given = opts && opts.maxCost;
  if (given !== undefined && !dollars(given)) return badCost(given);
  const held = takeLock(root);
  if (held) return held;
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(s, () => {
      interrupted = true;
      if (interrupt) interrupt();
    });
  }
  const loop = await reload(root);
  const left = await clearSession(root, loop);
  if (left.error) return left.error;
  const cfg = rt.loadConfig(root);
  if (loop && loop.active && !cfg.error) {
    // Whoever runs this sets the cap anew, so a loop that has spent its cap can be given more.
    loop.maxCost = dollars(given) || dollars(cfg.loop.maxCost) || loop.maxCost;
    const no = refusal(cfg, loop.maxCost) || (remaining(cfg, loop) < MIN_BUDGET && `${spent(cfg, loop)}. To go on, raise it: both loop.maxCost and --max-cost count from the start of the loop, and the lower applies`);
    if (no) return `${no}.`;
    save(root, loop);
  }
  return driveLocked(root, log);
}

async function driveLocked(root, log) {
  const backoff = Number(process.env.POTATO_LOOP_BACKOFF_MS) || 30000;
  let failures = 0;
  for (;;) {
    let loop = await reload(root);
    if (!loop || !loop.active || loop.kind !== 'indestructible') {
      // Sessions that ended by themselves may have left something in the background.
      if (loop && stopRequested(root, loop.id)) killFamily(null, markOf(loop.id));
      log(loop && loop.ended ? `loop ended: ${loop.ended.reason}` : 'no indestructible loop is running');
      return null;
    }
    if (interrupted) return `the driver was interrupted; the loop is not over. ${describe(loop)} \`${potato('loop run --max-cost <dollars>')}\` resumes it.`;
    // Nobody is watching this driver. On settings it cannot read, its caps (loop.maxCost, loop.maxCycles) may be
    // gone, so it stops rather than run on defaults.
    let cfg = rt.loadConfig(root);
    if (cfg.error) {
      end(root, loop, `${cfg.error}. Fix it, then start the loop again`);
      continue;
    }
    const no = refusal(cfg, loop.maxCost);
    if (no) {
      end(root, loop, no);
      continue;
    }
    const budget = remaining(cfg, loop);
    if (budget < MIN_BUDGET) {
      end(root, loop, spent(cfg, loop));
      continue;
    }
    const before = `${loop.cycle}:${loop.phase}`;
    log(`cycle ${loop.cycle}, ${loop.phase}: starting a session, allowed ${usd(budget)}`);
    const r = await session(root, loop, budget);
    loop = await reload(root);
    if (!loop) {
      log('the loop state could not be read after the session; stopping the driver');
      return null;
    }
    count(root, loop, r.cost, budget);
    const cost = r.cost === null ? `it did not say what it cost, so it counts as all of the ${usd(budget)} it was allowed` : usd(r.cost);
    log(`session ended: exit ${r.code}${r.err ? ` (${r.err})` : ''}; ${cost}; ${usd(loop.costUsd)} in all`);
    const left = r.halted ? await remains(() => r.stuck, markOf(loop.id)) : [];
    if (left.length) {
      rt.writeJson(sessionFile(root), { ...rt.readJson(sessionFile(root), {}), counted: true });
      if (loop.active) end(root, loop, `its session could not be ended (pid ${left.join(', ')})`);
      return `the session could not be ended; still running: pid ${left.join(', ')}.`;
    }
    fs.rmSync(sessionFile(root), { force: true });
    if (!loop.active || interrupted) continue;
    cfg = rt.loadConfig(root);
    if (!cfg.error && remaining(cfg, loop) < MIN_BUDGET) {
      end(root, loop, `${spent(cfg, loop)}${r.cost === null ? `. The last session ended (exit ${r.code}${r.err ? `: ${r.err}` : ''}) without saying what it cost, so all it was allowed is counted` : ''}`);
      continue;
    }
    failures = `${loop.cycle}:${loop.phase}` === before ? failures + 1 : 0;
    if (failures >= MAX_FAILURES) {
      end(root, loop, `${MAX_FAILURES} sessions in a row made no progress (last exit ${r.code}${r.err ? `: ${r.err}` : ''}); check that claude runs headless here with the potato plugin enabled`);
      continue;
    }
    if (failures) {
      const until = Date.now() + Math.min(backoff * 2 ** (failures - 1), 600000);
      while (Date.now() < until && !interrupted && !stopRequested(root, loop.id)) await sleep(Math.min(POLL_MS, until - Date.now()));
    }
  }
}

// Started from `/potato loop-indestructible`: the driver outlives the hook, writing to loop.log.
function spawnDriver(root, loop) {
  fs.mkdirSync(path.dirname(logFile(root)), { recursive: true });
  const out = fs.openSync(logFile(root), 'a');
  const child = spawn(process.execPath, [CLI, 'loop', 'run', '--max-cost', String(loop.maxCost)], {
    cwd: root,
    detached: true,
    stdio: ['ignore', out, out],
    env: process.env,
    windowsHide: true,
  });
  child.unref();
  fs.closeSync(out);
  return child.pid;
}

module.exports = { PHASES, load, active, owns, start, end, off, describe, prompt, afterGate, drive, spawnDriver, logFile, noteRel };
