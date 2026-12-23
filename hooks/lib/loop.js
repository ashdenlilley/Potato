'use strict';
// The loop: research, challenge, build, audit, commit, and round again with nobody in between.
// With tdd on, a seams phase comes first: where the work will be tested is settled before what the work is.
// The Stop hook drives it. A phase is done when its note exists and, for the two reviews, when the independent
// subagent ran; until then the agent is handed the phase again instead of being let go.
// "fragile" runs every cycle in the session that started it. "indestructible" is a driver (`potato loop run`)
// that starts a fresh headless session per cycle, so context never fills and a crashed session is retried.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const rt = require('./runtime');
const git = require('./git');
const { CLI } = require('./command');
const { killTree } = require('./tree');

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

const DRIVER_STALE_MS = 90000;
const DRIVER_BEAT_MS = 20000;

const file = (root) => path.join(rt.stateDir(root), 'loop.json');
const logFile = (root) => path.join(rt.stateDir(root), 'loop.log');
// A human stop is its own file, which nothing but a stop writes. loop.json is rewritten by the hook and the
// driver, and a write that read the state just before the stop would otherwise bring the loop back.
const stopFile = (root) => path.join(rt.stateDir(root), 'loop.stop');
const lockFile = (root) => path.join(rt.stateDir(root), 'loop.lock');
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

function start(root, opts) {
  if (!git.isRepo(root)) return { error: 'the loop commits every cycle, so it needs a git repository.' };
  // Checked before the branch is made: nobody watches the loop, so it must not start on settings it cannot read.
  const cfg = rt.loadConfig(root);
  const unread = cfg.error;
  if (unread) return { error: `${unread}. Fix it first: the loop runs unattended on these settings, its caps among them.` };
  const cur = active(root);
  if (cur) return { error: `a ${cur.kind} loop is already running (cycle ${cur.cycle}, ${cur.phase}). End it with /potato loop off first.` };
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
  const cost = loop.costUsd ? `, $${loop.costUsd.toFixed(2)} spent` : '';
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

// Stop hook, after the gate. `res` is the gate's outcome: { kind, out }. Returns what the hook prints.
function afterGate(root, sid, cfg, input, res) {
  const loop = load(root);
  if (!owns(loop, sid)) return res.out;
  if (res.kind === 'red') return res.out; // the gate is holding the agent; the phase waits for green

  const cycleNow = loop.cycle;
  const said = res.out && res.out.systemMessage;
  const advised = res.out && res.out.hookSpecificOutput && res.out.hookSpecificOutput.additionalContext;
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
    return { ...(said ? { systemMessage: said } : {}), decision: 'block', reason: advised ? `${advised}\n\n${reason}` : reason };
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

// One headless session on the current phase. A `.js` POTATO_CLAUDE is run with node (the tests' stand-in).
// The prompt goes in on stdin, so on Windows the command can go through the shell (npm installs claude as a
// .cmd, which cannot be spawned directly) without the prompt ever being parsed by cmd.exe.
function session(root, loop) {
  const bin = process.env.POTATO_CLAUDE || 'claude';
  const argv = ['-p', '--permission-mode', 'bypassPermissions', '--output-format', 'json'];
  const js = /\.js$/i.test(bin);
  const shell = !js && process.platform === 'win32';
  const env = { ...process.env, POTATO_LOOP: loop.id };
  // A session started from inside Claude Code would otherwise be taken for a nested one.
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PROJECT_DIR']) delete env[k];
  const opts = { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true };
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      // Through the shell the command is one string (Node deprecates an argument list with shell: true);
      // every argument is a fixed word, so only the program's path needs quoting.
      if (shell) child = spawn([`"${bin}"`, ...argv].join(' '), { ...opts, shell: true });
      else child = js ? spawn(process.execPath, [bin, ...argv], opts) : spawn(bin, argv, opts);
    } catch (e) {
      resolve({ code: -1, cost: 0, err: e.message });
      return;
    }
    child.stdin.on('error', () => {});
    child.stdin.end(prompt(loop));
    // Through a shell, killing the child would only kill cmd.exe; take the whole tree.
    const kill = () => (shell ? killTree(child.pid) : child.kill());
    const timer = setTimeout(kill, SESSION_MS);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', () => {});
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, cost: 0, err: e.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      let cost = 0;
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
      resolve({ code, cost });
    });
  });
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// One driver per loop. The lock is a file the driver keeps touching; one nobody has touched for a while was
// left by a driver that died, and is taken over. A pid alone cannot say that: Windows reuses them.
function takeLock(root) {
  const f = lockFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(f, String(process.pid), { flag: 'wx' });
      const beat = setInterval(() => {
        try {
          fs.utimesSync(f, new Date(), new Date());
        } catch {
          // gone or locked for a moment; the next beat tries again
        }
      }, DRIVER_BEAT_MS);
      return { release: () => (clearInterval(beat), fs.rmSync(f, { force: true })) };
    } catch (e) {
      if (e.code !== 'EEXIST') return { error: `cannot take the driver lock ${f}: ${e.message}` };
    }
    let age;
    try {
      age = Date.now() - fs.statSync(f).mtimeMs;
    } catch {
      continue; // released between the two calls
    }
    if (age < DRIVER_STALE_MS) return { error: `a driver is already running this loop (pid ${fs.readFileSync(f, 'utf8').trim()}); two would work the same tree at once.` };
    fs.rmSync(f, { force: true });
  }
  return { error: `another driver took the lock ${f} at the same moment.` };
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
async function drive(root, log) {
  const lock = takeLock(root);
  if (lock.error) return lock.error;
  try {
    await driveLocked(root, log);
    return null;
  } finally {
    lock.release();
  }
}

async function driveLocked(root, log) {
  const backoff = Number(process.env.POTATO_LOOP_BACKOFF_MS) || 30000;
  let failures = 0;
  for (;;) {
    let loop = await reload(root);
    if (!loop || !loop.active || loop.kind !== 'indestructible') {
      log(loop && loop.ended ? `loop ended: ${loop.ended.reason}` : 'no indestructible loop is running');
      return;
    }
    // Nobody is watching this driver. On settings it cannot read, its caps (loop.maxCost, loop.maxCycles) may be
    // gone, so it stops rather than run on defaults.
    const unread = rt.loadConfig(root).error;
    if (unread) {
      end(root, loop, `${unread}. Fix it, then start the loop again`);
      continue;
    }
    const before = `${loop.cycle}:${loop.phase}`;
    log(`cycle ${loop.cycle}, ${loop.phase}: starting a session`);
    const r = await session(root, loop);
    loop = await reload(root);
    if (!loop) {
      log('the loop state could not be read after the session; stopping the driver');
      return;
    }
    loop.costUsd = (loop.costUsd || 0) + r.cost;
    save(root, loop);
    log(`session ended: exit ${r.code}${r.err ? ` (${r.err})` : ''}, $${r.cost.toFixed(2)}, $${loop.costUsd.toFixed(2)} in all`);
    if (!loop.active) continue;
    const cfg = rt.loadConfig(root);
    if (cfg.loop.maxCost > 0 && loop.costUsd >= cfg.loop.maxCost) {
      end(root, loop, `spent $${loop.costUsd.toFixed(2)} of loop.maxCost`);
      continue;
    }
    failures = `${loop.cycle}:${loop.phase}` === before ? failures + 1 : 0;
    if (failures >= MAX_FAILURES) {
      end(root, loop, `${MAX_FAILURES} sessions in a row made no progress (last exit ${r.code}${r.err ? `: ${r.err}` : ''}); check that claude runs headless here with the potato plugin enabled`);
      continue;
    }
    if (failures) await sleep(Math.min(backoff * 2 ** (failures - 1), 600000));
  }
}

// Started from `/potato loop-indestructible`: the driver outlives the hook, writing to loop.log.
function spawnDriver(root) {
  fs.mkdirSync(path.dirname(logFile(root)), { recursive: true });
  const out = fs.openSync(logFile(root), 'a');
  const child = spawn(process.execPath, [CLI, 'loop', 'run'], {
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

module.exports = { PHASES, load, active, owns, start, end, stop, describe, prompt, afterGate, drive, spawnDriver, logFile, noteRel };
