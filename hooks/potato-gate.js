'use strict';
// Stop: the back pressure. The agent may not finish while the project's own checks are red.
// Cheapest first: rules, lint and types run together; tests wait for those; verification waits for tests.

const fs = require('fs');
const path = require('path');
const rt = require('./lib/runtime');
const git = require('./lib/git');
const rules = require('./lib/rules');
const detect = require('./lib/detect');
const checks = require('./lib/checks');
const ledger = require('./lib/ledger');
const deps = require('./lib/deps');
const sections = require('./lib/sections');
const baselineRun = require('./lib/baseline');
const scope = require('./lib/scope');
const asked = require('./lib/asked');
const reuse = require('./lib/reuse');
const humanNotes = require('./lib/notes');
const loop = require('./lib/loop');
const approvals = require('./lib/approvals');
const logicOf = require('./lib/logic');
const others = require('./lib/others');
const seenred = require('./lib/seenred');
const background = require('./lib/background');
const { potato } = require('./lib/command');

const BUDGET_MS = 1000 * 1000;
const REPORT_LABELS = ['Changed', 'Verified', 'Not verified', 'Needs you'];

function hasLabel(text, label) {
  return new RegExp(`(^|\\n)[\\s>*#_-]*${label}[*_]*\\s*:`, 'i').test(text);
}

function readOr(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// The line of a check's output that says what went wrong, as well as a pattern can tell: not a banner or a passing test.
function firstFailure(output) {
  const lines = output.split('\n').map((l) => l.trim()).filter((l) => l && !/^(?:[✔✓√>]|ok\b|[=_-]{3}|New since)/.test(l));
  return (lines.find((l) => /could not run|error|fail|not ok|expected|[✖✗✕×]/i.test(l)) || lines[0] || output).slice(0, 200);
}

function secs(ms) {
  return (ms / 1000).toFixed(1) + 's';
}

// Adding potato rules only tightens. The file counts as weakened only if a rule that existed at base is gone or altered.
function rulesOnlyAdded(root, base) {
  const shown = base ? git.git(root, ['show', `${base}:./.potato/rules.json`]) : { ok: false };
  if (!shown.ok) return true;
  let before;
  let after;
  try {
    before = rules.parseRules(shown.out).rules || [];
    after = rules.parseRules(readOr(path.join(root, '.potato', 'rules.json'))).rules || [];
  } catch {
    return false;
  }
  const key = (r) => JSON.stringify([r.id, r.pattern, r.flags || '', r.paths || [], r.except || []]);
  const now = new Set(after.map(key));
  return before.every((r) => now.has(key(r)));
}

// Returns { kind, out }: kind is off, clean, red, released, advised, ask or green; out is what the hook prints.
// detail is what an advised red would tell the agent.
// Kind is waiting when background work has to end first: nothing was run, certified or counted as an attempt.
// Kind is moved when the checks passed but files changed under them, so what passed is not what is there now.
// In a loop the report and the large-change review are left to the loop's own audit phase.
// away: this is a tree Claude left. again: the second pass, after files changed during the first.
// slow: filled with the rules the scan had to stop.
async function gate(input, root, sid, cfg, looping, state, { started = Date.now(), away, again, slow = [] } = {}) {
  const touched = rt.readTouched(root, sid);
  const fp = git.fingerprint(root, touched);
  const mode = state.mode;
  if (mode === 'off') return { kind: 'off' };
  const baseline = state.baseline;
  const base = git.validBase(root, baseline.head);

  // In report mode the checks ran once in the background at session start. Files that run left behind
  // (caches) are not the agent's work, and a tree that only gained them has not changed.
  const reportOnly = cfg.gate.preexisting === 'report';
  let known = reportOnly ? baselineRun.load(root, sid) : null;
  // Only the tree the session started in had that run. It holds for a worktree that began at the same commit.
  if (reportOnly && !known && state.home && baseline.head === ((rt.loadSession(state.home, sid) || {}).baseline || {}).head) known = baselineRun.load(state.home, sid);
  if (known && known.done && known.clean) {
    if (state.lastGreen === known.fpStart) state.lastGreen = known.fpEnd;
    baseline.dirty = [...new Set((baseline.dirty || []).concat(known.artefacts || []))];
    // The next check run may write them again, so what they held is no evidence of anything.
    for (const p of known.artefacts || []) if (baseline.seen) delete baseline.seen[p];
  }

  // Open corrections are the session's, so the tree Claude is in answers for them.
  // Telling a correction from an instruction is a guess, so it holds nobody up unless that was asked for.
  const open = away || !(cfg.ratchet.block || mode === 'strict' || looping) ? [] : ledger.listOpen(root, sid);
  const dirty = fp !== state.lastGreen;
  // Whether a check has passed on this work: a pass on which none ran leaves that as it was.
  const standing = (checked) => ({ result: checked ? 'green' : 'unchecked', at: Date.now() });
  const checkedBefore = !!state.fullGreen || state.scopedGreens > 0;
  if (!dirty && !open.length && !state.reportDue) {
    // The change that was red has been undone.
    if (state.gate && ['red', 'released'].includes(state.gate.result)) {
      state.gate = standing(checkedBefore);
      rt.saveSession(root, sid, state);
    }
    return { kind: 'clean' };
  }
  // "Already handed back" is specific to this tree and these open corrections; anything new is gated again.
  const settledKey = (print) => `${print}|${open.map((e) => e.id).sort().join(',')}`;
  if (!state.reportDue && (settledKey(fp) === state.releasedAt || settledKey(fp) === state.advisedAt)) return { kind: 'clean' };

  const bg = background.pending(input, state.waiting || {}, { shells: !looping });
  state.waiting = bg.seen;
  if (bg.tasks.length) {
    rt.saveSession(root, sid, state);
    return { kind: 'waiting', out: bg.fresh ? { systemMessage: background.describe(bg.tasks) } : null };
  }
  // A loop's session is the one doing the work, and an open correction is this session's to answer.
  const files = looping || open.length ? null : others.theirs(root, sid, state);
  if (files) {
    const list = `${files.slice(0, 8).join(', ')}${files.length > 8 ? ', …' : ''}`;
    state.noted = state.noted || [];
    if (state.noted.includes(`others ${list}`)) return { kind: 'clean' };
    state.noted.push(`others ${list}`);
    rt.saveSession(root, sid, state);
    return { kind: 'clean', out: { systemMessage: `potato: this session changed nothing, so it is not held up over files another open session changed: ${list}. They were not checked here.` } };
  }

  const kind = (p) => (rules.matchAny(p, cfg.gate.nonCode) || p.startsWith('.potato/') ? null : rules.matchAny(p, cfg.guard.tests) ? 'test' : 'src');
  const problems = [];
  const notes = [];
  const waiting = [];
  const ran = [];
  const old = [];
  let mine = [];
  let moved = new Map(); // moved files' own line counts, so a move is not counted as all new lines
  let glance = [];
  let sums = null;
  let ranFull = false;
  let bare = false; // the project has no checks to run
  let fpEnd = fp;
  let shifted = []; // files that changed while the checks ran, less those the checks write themselves

  if (dirty) {
    const atStart = git.snapshot(root, touched);
    const plan = detect.resolve(root, cfg);
    // What a person approved in this session, and what was on record before it. An entry that turned up during the
    // session without a yes was written by the agent, and approves nothing.
    const given = approvals.given(root, sid);
    let forged = [];
    bare = !plan.checks.length;
    // Files moved with a plain mv are paired as moves, so their old lines are not new and a moved test is not deleted.
    const scan = git.withMoveIndex(root, base, git.createdFiles(root, state), (env) => {
      mine = git.sessionChanges(root, state, touched, env);
      const renames = Object.fromEntries(mine.filter((c) => c.from).map((c) => [c.path, c.from]));
      moved = git.moveStats(root, base, renames, env);
      const onRecord = rules.acceptedIn(root, base);
      const ours = onRecord.filter((e) => mine.some((c) => c.path === e.path));
      forged = ours.filter((e) => !given.some((g) => JSON.stringify(g) === JSON.stringify(e.marks))).map((e) => e.path);
      const accepted = given.concat(onRecord.filter((e) => !ours.includes(e)).map((e) => e.marks)).flat();
      return rules.scanFiles(
        root,
        mine.filter((c) => c.code !== 'D').map((c) => c.path),
        { mode: 'added', base, suppressions: true, allow: cfg.guard.allow, exclude: cfg.guard.exclude, accepted, renames, notes: humanNotes.DEBUG, env }
      );
    });
    slow.push(...scan.slow);
    if (scan.hits.length) problems.push({ name: 'potato rules', body: rules.formatHits(scan.hits, 25) });
    if (forged.length) problems.push({ name: 'weakened checks', body: `${forged.join(', ')}: "accepts" says a person approved a suppression, and nobody did in this session. Remove the entry and what it covers.` });
    glance = humanNotes.collect(root, base, mine, scan.noted, cfg);
    for (const a of scan.accepted) glance.push(`left switched off, as approved: ${a.file} (${a.what}: ${a.text}). It is in .potato/debt/; commit that with the change.`);

    // A move takes the file away from its old path: a protected file or a test moved elsewhere is changed or deleted there.
    const isTest = (p) => rules.matchAny(p, cfg.guard.tests);
    const configChanged = [
      ...new Set(
        mine
          .flatMap((c) => [c.code !== 'A' && c.path, c.code === 'R' && c.from])
          .filter((p) => p && rules.matchAny(p, cfg.guard.protected))
          .filter((p) => !(p === '.potato/rules.json' && rulesOnlyAdded(root, base)))
      ),
    ];
    // Scripts and tool tables the checks rely on, in manifests that change for other reasons: named one by one.
    const approved = new Set();
    for (const c of base ? mine.filter((m) => m.code !== 'A' && sections.holds(m.from || m.path)) : []) {
      const was = c.from || c.path;
      const before = git.git(root, ['show', `${base}:./${was}`]).out;
      const after = c.code === 'D' ? '' : readOr(path.join(root, c.path));
      const parts = sections.changed(was, before, after, cfg, path.dirname(path.join(root, c.path)));
      if (!parts.length) continue;
      const text = `${c.path} (${parts.map((s) => s.label).join(', ')})`;
      configChanged.push(text);
      if (parts.every((s) => asked.sectionChange(state.prompt, was, s))) approved.add(text);
    }
    const testsDeleted = mine.filter((c) => (c.code === 'D' && isTest(c.path)) || (c.code === 'R' && isTest(c.from) && !isTest(c.path))).map((c) => (c.code === 'R' ? c.from : c.path));
    // In strict mode these block, unless the human's prompt asked for that change by name.
    const prompt = state.prompt || '';
    const unasked = (list, isAsked) => mode === 'strict' && list.some((x) => !isAsked(x));
    if (configChanged.length) {
      const msg = `check config changed: ${configChanged.join(', ')}`;
      if (unasked(configChanged, (rel) => approved.has(rel) || asked.configChange(prompt, rel))) problems.push({ name: 'weakened checks', body: `${msg}\nRevert it. In strict mode check config is not yours to change; tell the human what is needed.` });
      else notes.push(`${msg}. Worth your eye.`);
    }
    if (testsDeleted.length) {
      const msg = `tests deleted: ${testsDeleted.join(', ')}`;
      if (unasked(testsDeleted, (rel) => asked.testDeletion(prompt, rel))) problems.push({ name: 'weakened checks', body: `${msg}\nRestore them unless the behaviour they covered is gone, and say which.` });
      else notes.push(`${msg}. Worth your eye.`);
    }

    if (cfg.guard.dependencies !== 'allow') {
      const added = [];
      for (const c of mine) {
        if (c.code === 'D' || !deps.isManifest(c.path)) continue;
        const before = base ? git.git(root, ['show', `${base}:./${c.from || c.path}`]).out : '';
        for (const name of deps.added(c.path, before, readOr(path.join(root, c.path)))) added.push(`${name} (${c.path})`);
      }
      if (added.length) {
        const msg = `new dependencies: ${added.join(', ')}`;
        if (unasked(added, (name) => asked.dependency(prompt, name.split(' ')[0]))) problems.push({ name: 'new dependencies', body: `${msg}\nRemove them and use what the codebase, the standard library or an installed dependency already offers, or say which is needed and why.` });
        else notes.push(`${msg}. Worth your eye.`);
      }
    }

    // What changed since the gate last passed, as opposed to since the session began.
    sums = Object.fromEntries(mine.map((c) => [c.path, c.code === 'D' ? 'gone' : git.hashFile(path.join(root, c.path))]));
    const verified = state.verified || {};
    const delta = Object.keys(sums).filter((p) => sums[p] !== verified[p]).concat(Object.keys(verified).filter((p) => !(p in sums)));
    const nonCodeOnly = cfg.gate.skipNonCode && delta.length > 0 && delta.every((p) => rules.matchAny(p, cfg.gate.nonCode));

    // Test-first, as far as a gate can see it: logic changed since the last green gate comes with a test change,
    // or with a debt entry that says why it has none. An entry covers the files it was written for while it is on record.
    let unproven = [];
    if (cfg.tdd.enabled) {
      const live = delta.filter((p) => p in sums && sums[p] !== 'gone');
      const src = live.filter((p) => rules.isCode(p) && kind(p) === 'src');
      const logic = src.length && !live.some((p) => kind(p) === 'test') ? logicOf.changed(root, base, src, { mine, state, cfg }) : [];
      const waivers = { ...state.waivers };
      for (const p of live) if (p.startsWith('.potato/debt/') && /^no test\b/i.test(String((rt.readJson(path.join(root, p), null) || {}).what))) waivers[p] = [...new Set(logic.concat(waivers[p] || []))];
      state.waivers = Object.fromEntries(Object.entries(waivers).filter(([p]) => fs.existsSync(path.join(root, p))));
      const waived = new Set(Object.values(state.waivers).flat());
      const untested = logic.filter((p) => !waived.has(p));
      const excused = state.noTests && mode !== 'strict' && !looping;
      if (untested.length && excused) glance.push('you asked for no tests, so logic changed without one is let through in this session. Ask for tests to bring the check back.');
      else unproven = untested;
    }
    if (nonCodeOnly && !bare) notes.push(checkedBefore ? 'only non-code files changed since the checks last passed, so they were not run again.' : 'only non-code files changed, so no checks were run.');

    // Scoping is for the retries. Until the whole suite has been green once in this session, the gate runs
    // every check in full: that is what catches a suite that was already red, and a break outside the
    // changed files' own tests. (In report mode the background run at session start was that full run.)
    // A long session would otherwise never see the whole suite again, so every so often a gate is full.
    const fullDue = cfg.gate.fullEvery > 0 && (state.scopedGreens || 0) >= cfg.gate.fullEvery;
    // A test that was red before the work has to be seen green, and the scoped run may leave it out.
    if (unproven.length && known && !known.done) known = baselineRun.wait(root, sid, 90000);
    const redBefore = unproven.length > 0 && (seenred.seen(root, sid) || seenred.known(known, state).length > 0);
    const scoped = cfg.gate.scope === 'changed' && !fullDue && !redBefore && (state.fullGreen || (reportOnly && known && known.done && known.clean));
    ranFull = !scoped && !nonCodeOnly && plan.checks.length > 0;
    // Checks `potato doctor` already ran green, in full and with the gate's own runner, on exactly this tree.
    const already = cfg.gate.reuse && git.isRepo(root) ? reuse.green(root, fp, plan.checks) : new Set();

    let staticRed = scan.hits.length > 0;
    let testRed = false;
    for (const original of nonCodeOnly ? [] : plan.checks) {
      if (already.has(original.name)) {
        ran.push({ name: original.name, kind: original.kind, run: original.run, ok: true, ms: 0, reused: true, at: atStart });
        continue;
      }
      let check = original;
      if (scoped) {
        const narrow = scope.plan(root, original, delta.length ? delta : Object.keys(sums), cfg.guard.tests);
        if (narrow && narrow.skip) continue; // nothing this check covers has changed
        if (narrow) check = { ...original, run: narrow.run, name: `${original.name} (scoped)` };
      }
      const later = check.kind === 'test' || check.kind === 'verify';
      if ((later && staticRed) || (check.kind === 'verify' && testRed)) {
        waiting.push(check.name);
        continue;
      }
      // The first pass already ran this on the tree as it is now.
      const kept = again && again.kept.find((r) => r.name === check.name && r.run === check.run);
      if (kept) {
        ran.push(kept);
        continue;
      }
      const budgetMs = BUDGET_MS - (Date.now() - started);
      if (budgetMs < 5000) {
        problems.push({ name: check.name, body: `Not run: the gate ran out of time. Make the earlier checks faster or raise gate.checkTimeout in .potato/config.json.` });
        continue;
      }
      const at = git.snapshot(root, touched);
      const res = checks.runCheck(root, check, { timeout: cfg.gate.checkTimeout, outputChars: cfg.gate.outputChars, budgetMs });
      res.at = at;
      ran.push(res);
      if (res.ok) continue;
      if (reportOnly) {
        if (known && !known.done) known = baselineRun.wait(root, sid, 90000);
        const before = known && known.checks && known.checks[original.name];
        if (before && !before.ok && !before.tainted) {
          const fresh = (res.sig || []).filter((s) => !before.sig.includes(s));
          if (!fresh.length) {
            // Every failure here was already failing when the session began: report it, do not block on it.
            res.preexisting = true;
            old.push(original.name);
            continue;
          }
          res.output = `New since this session started (the rest was already failing):\n${fresh.slice(0, 20).map((s) => `  ${s}`).join('\n')}\n\n${res.output}`;
        }
      }
      problems.push({ cannot: !!res.cannot, first: firstFailure(res.output), name: `${res.name}${res.cannot ? ' (could not run)' : ''}  \`${res.run}\`  (${res.timedOut ? 'timed out' : 'exit ' + res.code}, ${secs(res.ms)})`, body: res.output });
      if (later) testRed = true;
      else staticRed = true;
    }
    // Judged last, as whether an existing test covers the change shows only once the tests have run. While they are red
    // or held up, the gate is red anyway and this can wait.
    const undecided = redBefore && (testRed || plan.checks.some((c) => c.kind === 'test' && waiting.includes(c.name)));
    if (unproven.length && !undecided && !seenred.fixed(root, sid, state, known, ran))
      problems.push({
        name: 'tdd',
        body:
          `logic changed with no test changed: ${unproven.slice(0, 8).join(', ')}${unproven.length > 8 ? ', …' : ''}\n` +
          `Write the failing test this change should have started from, at a seam ${cfg.tdd.confirm && !looping ? 'the human agreed' : 'you named'}, and see it pass.\n` +
          'If no test can hold it (a rename, a pure refactor, generated code), put that on the record once for these files instead:\n' +
          `  ${potato('debt add --what "no test: <why>" --upgrade "<when it needs one>"')}`,
      });
    // Green counts for the tree the checks started on. The fingerprint comes first, so a change after it is either
    // seen in the snapshot or makes the next gate run.
    fpEnd = git.fingerprint(root, touched);
    const edited = rt.readTouched(root, sid);
    const now = git.snapshot(root, edited);
    const own = new Set(state.outputs || []);
    shifted = git.differing(atStart, now).filter((p) => !own.has(p));
    if (shifted.length && !problems.length) {
      // Checks write files too. One that settles (a formatter, a new snapshot or build) is the same after a second
      // pass. One written anew each time (a report with a date in it) changes in both passes, and from then on is known
      // to be the checks' own. For code and tracked files, which a person may be typing in, that takes two gates; a
      // file an edit tool wrote is never the checks' own.
      const before = state.moving || [];
      const written = shifted.filter((p) => {
        if (edited.includes(p)) return false;
        const twice = !!again && again.shifted.includes(p);
        return String(now[p]).startsWith('?') && !rules.isCode(p) ? twice || before.includes(p) : twice && before.includes(p);
      });
      state.outputs = [...own, ...written];
      shifted = shifted.filter((p) => !written.includes(p));
      if (shifted.length && !again && Date.now() - started < BUDGET_MS / 2) {
        // Judge the tree again as it is now, keeping what already ran on it. Docs cannot turn a check red.
        const matters = (p) => !state.outputs.includes(p) && !(cfg.gate.skipNonCode && rules.matchAny(p, cfg.gate.nonCode));
        const kept = ran.filter((r) => r.ok && !git.differing(r.at, now).some(matters));
        return gate(input, root, sid, cfg, looping, state, { started, away, slow, again: { shifted, kept } });
      }
      state.moving = shifted;
    }
    // Everything the baseline run found red, whether or not a scoped gate happened to run it again.
    if (reportOnly && known && known.done)
      for (const [name, c] of Object.entries(known.checks || {})) if (!c.ok && !c.tainted && !old.includes(name)) old.push(name);
  }

  if (open.length) {
    problems.push({
      name: 'open corrections',
      body:
        open.map((e) => `${e.id}: "${e.prompt.replace(/\s+/g, ' ').slice(0, 140)}"`).join('\n') +
        '\nPromote each to the highest layer that holds it, then record it:\n' +
        `  ${potato('ledger resolve <id> --layer codebase|static|verification|prose|human --ref <file|rule:id> --lesson "<one line>"')}\n` +
        `or, if it was not a correction:  ${potato('ledger dismiss <id>')}`,
    });
  }

  const summary = ran.map((r) => `${r.ok ? '✓' : r.preexisting ? '○' : '✗'} ${r.name}${r.preexisting ? ' (already red)' : r.reused ? ' (doctor run, reused)' : ''}`).join(' · ');
  const tookMs = Date.now() - started;

  if (problems.length) {
    state.blocks = (state.blocks || 0) + 1;
    const max = cfg.gate.maxAttempts;
    const failed = problems.map((p) => p.name.split('  ')[0]);
    const notStarted = problems.every((p) => p.cannot);
    const gist = `Not passing: ${failed.join(', ')}. First problem: ${(problems[0].first || problems[0].body.split('\n')[0]).replace(/[.:]$/, '')}.`;
    let body = problems.map((p) => `✗ ${p.name}\n${p.body}`).join('\n\n');
    if (waiting.length) body += `\n\n○ not run until the above is green: ${waiting.join(', ')}`;
    if (body.length > 8500) body = body.slice(0, 8500) + '\n… (truncated; full logs are at the paths above)';

    if (mode === 'advise') {
      state.blocks = 0;
      state.advisedAt = settledKey(shifted.length ? fp : git.fingerprint(root, touched));
      state.gate = { result: 'red', at: Date.now(), failed };
      rt.saveSession(root, sid, state);
      rt.logEvent(root, { sid, type: 'gate', result: 'advised', failed, ms: tookMs });
      return {
        kind: 'advised',
        out: {
          // Only for the human: at Stop, anything handed to the agent makes it carry on working.
          systemMessage: `potato (advise): ${notStarted ? 'a check could not run' : 'the checks are RED'}, so this work is not verified. ${gist}`,
        },
        detail: `potato gate (advise): ${notStarted ? 'NOT VERIFIED' : 'RED'}. Nothing blocks in this mode, but this is not done.\n\n${body}`,
      };
    }

    // Stopping again with the tree untouched and the same failures is the agent saying it cannot fix this
    // from here. Asking three more times buys nothing, so hand back now.
    const after = git.fingerprint(root, touched);
    const stuck = !!state.lastRed && state.lastRed.key === settledKey(after) && state.lastRed.failed === failed.join(',');
    // The same failures after a change: the change missed the cause. Said once, as a fact, with where to look.
    const sig = ran.filter((r) => !r.ok && !r.preexisting).flatMap((r) => r.sig || []).join('\n');
    const same = !!sig && !!state.lastRed && state.lastRed.sig === sig;
    const repeated = same && !stuck && !state.lastRed.told;
    state.lastRed = { key: settledKey(after), failed: failed.join(','), sig, told: same && (repeated || !!state.lastRed.told) };
    if (state.blocks > max || stuck) {
      // Unverified work handed back is debt, written where the next person will see it.
      const attempts = stuck ? state.blocks - 1 : max;
      const what = `Gate released red after ${attempts} attempt${attempts === 1 ? '' : 's'}${stuck ? ' with no further change' : ''}; failing: ${failed.join(', ')}`;
      if (!ledger.listDebt(root).some((d) => d.auto && d.what === what))
        ledger.addDebt(root, { what, upgrade: 'before this work is merged or built on', auto: true });
      state.blocks = 0;
      state.releasedAt = settledKey(shifted.length ? fp : git.fingerprint(root, touched));
      state.gate = { result: 'released', at: Date.now(), failed };
      rt.saveSession(root, sid, state);
      rt.logEvent(root, { sid, type: 'gate', result: 'released', failed, ms: tookMs });
      return {
        kind: 'released',
        out: {
          systemMessage: `potato: ${notStarted ? 'a check still could not run' : 'gate still RED'} after ${attempts} attempt${attempts === 1 ? '' : 's'}${stuck ? ' and no further change' : ''}, handing back to you. ${gist} This work is not verified.`,
        },
      };
    }

    state.gate = { result: 'red', at: Date.now(), attempt: state.blocks, max, failed };
    rt.saveSession(root, sid, state);
    rt.logEvent(root, { sid, type: 'gate', result: 'red', attempt: state.blocks, failed, ms: tookMs });
    return {
      kind: 'red',
      out: {
        decision: 'block',
        reason:
          (notStarted
            ? `potato gate: NOT VERIFIED (attempt ${state.blocks}/${max}). You cannot finish yet: a check could not run, so it says nothing about your change. Get it running as described below, then stop again.`
            : `potato gate: RED (attempt ${state.blocks}/${max}). You cannot finish yet. Fix the root cause of each failure, then stop again.`) +
          `\n\n${body}\n\n` +
          (repeated ? `These are exactly the failures from before your last change, so that change did not reach the cause. Read the first failure again before editing${base ? `; \`git diff ${base.slice(0, 10)}\` shows everything this session has changed` : ''}.\n\n` : '') +
          `Do not suppress, skip or weaken a check to get green. If a failure cannot be fixed from here (a test that contradicts the spec, a tool you cannot install, something only the human can decide), change nothing more, say so plainly and stop: the gate hands back to the human when you stop without a further change, or after ${max} attempts.`,
      },
    };
  }

  if (shifted.length) {
    const what = `${shifted.slice(0, 5).join(', ')}${shifted.length > 5 ? ', …' : ''}`;
    state.gate = { result: 'red', at: Date.now(), failed: ['files changed during the checks'] };
    rt.saveSession(root, sid, state);
    rt.logEvent(root, { sid, type: 'gate', result: 'moved', files: shifted.slice(0, 20), ms: tookMs });
    return { kind: 'moved', out: { systemMessage: `potato: nothing failed, but ${what} changed while the checks ran, so this work is not verified. The checks run again when the agent next stops.` } };
  }

  const firstTry = !state.blocks;
  state.lastGreen = fpEnd;
  delete state.moving;
  state.blocks = 0;
  delete state.releasedAt;
  delete state.advisedAt;
  delete state.lastRed;
  if (sums) {
    state.verified = sums;
    if (cfg.tdd.enabled) state.prints = logicOf.prints(root, Object.keys(sums).filter((p) => kind(p) === 'src'));
  }
  if (ran.length) seenred.spend(root, sid, state, ran);
  if (ranFull) {
    state.fullGreen = true;
    state.scopedGreens = 0;
  } else if (ran.length) state.scopedGreens = (state.scopedGreens || 0) + 1;
  state.gate = standing(ran.length ? ran.some((r) => r.ok) : checkedBefore && !bare);
  if (ran.length) {
    const reused = ran.filter((r) => r.reused).map((r) => r.name);
    if (reused.length) rt.count(root, sid, { reused: reused.length });
    rt.logEvent(root, { sid, type: 'gate', result: 'green', firstTry, checks: ran.map((r) => r.name), reused, ms: tookMs });
  }

  const threshold = cfg.review.suggestAtLines;
  if (dirty && threshold > 0 && !looping && !state.reviewAsked) {
    const lines = git.changedLineCount(root, baseline.head, mine.map((c) => c.path), moved);
    if (lines >= threshold) {
      state.reviewAsked = true;
      rt.saveSession(root, sid, state);
      const ask = `potato: the gate is green, and this is a large change (${lines} lines). Before finishing, get a read from someone who did not write it: launch the potato:reviewer subagent on the diff, fix any blocker it reports, then stop again. It checks correctness and missing verification, not style.`;
      if (mode !== 'advise') return { kind: 'ask', out: { decision: 'block', reason: ask } };
      notes.push(`this is a large change (${lines} lines). /potato:review has it read by someone who did not write it.`);
    }
  }

  const last = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : null;
  if (cfg.report.required && !looping && mode !== 'advise' && last !== null && (state.reportDue || mine.length > 0)) {
    const missing = REPORT_LABELS.filter((l) => !hasLabel(last, l));
    if (missing.length && (state.reportAsks || 0) < 2) {
      state.reportDue = true;
      state.reportAsks = (state.reportAsks || 0) + 1;
      rt.saveSession(root, sid, state);
      return {
        kind: 'ask',
        out: {
          decision: 'block',
          reason:
            `potato: the gate is green. Close with the report so the human reviews evidence instead of the diff (missing: ${missing.join(', ')}). ` +
            'Four labelled lines, plain and short:\nChanged: <what, in a line>\nVerified: <what you ran -> result, or "left to the gate">\nNot verified: <what you did not check, or "nothing">\nNeeds you: <decisions or review the human owes, or "nothing">',
        },
      };
    }
    if (missing.length) notes.push('no end-of-task report was given, so check what was verified yourself.');
    state.reportDue = false;
  }

  // Told once per session, and written down, so a red check that nobody was asked to fix is not forgotten.
  if (old.length && !state.knownRedNoted && !problems.length) {
    state.knownRedNoted = true;
    const what = `Already failing before the session, not fixed: ${old.join(', ')}`;
    if (!ledger.listDebt(root).some((d) => d.auto && d.what === what)) {
      ledger.addDebt(root, { what, upgrade: 'before relying on this check to catch new breakage', auto: true });
      state.lastGreen = git.fingerprint(root, touched);
    }
    const unable = new Map(ran.filter((r) => r.cannot).map((r) => [r.name, r.cannot]));
    notes.push(`${old.map((n) => (unable.has(n) ? `${n} (could not run: ${unable.get(n).replace(/\.$/, '')})` : n)).join(', ')} was already failing when this session started and was left as it was. Recorded as debt.`);
  }

  // Said once per session each: a note repeated on every turn stops being read.
  state.noted = state.noted || [];
  for (const n of glance.filter((g) => !state.noted.includes(g))) {
    notes.push(n);
    state.noted.push(n);
  }
  rt.saveSession(root, sid, state);
  const parts = [];
  // Size is evidence too: the human sees how much was written without opening the diff.
  let wrote = '';
  if (mine.length) {
    const size = git.addedByKind(root, baseline.head, mine.filter((c) => c.code !== 'D').map((c) => c.path), kind, moved);
    if (size.files) wrote = ` · +${size.src} source, +${size.test} test lines in ${size.files} file${size.files === 1 ? '' : 's'}`;
  }
  if (ran.length) parts.push(`potato ${summary} (${secs(tookMs)})${wrote}`);
  for (const n of notes) parts.push(`potato: ${n}`);
  return { kind: 'green', out: parts.length ? { systemMessage: parts.join('\n') } : null };
}

// Settings or rules that cannot be read mean the checks in force are not the ones the project asked for, and an
// older vendored runner means CI's are not the hooks'. The human hears each problem once per session, whatever the
// gate decided; it never blocks, because these files are protected and may be wrong from before the session.
// A rule stopped for taking too long is the same: the agent did not write it, so it is told to the human for each file,
// and CI, which fails on it, is what keeps it from going unfixed.
// The same goes for work the gate could not measure because potato joined the session at this Stop.
function tellOnce(root, sid, cfg, res, joined, slow) {
  if (res.kind === 'off') return;
  const said = [];
  if (joined) {
    const moved = rt.homeRoot(root) !== root;
    const left = joined.length ? `. Already uncommitted and not gated: ${joined.slice(0, 8).join(', ')}${joined.length > 8 ? ', …' : ''}` : '';
    if (!moved) said.push(['joined', `potato: it was not running when this session started, so it measures from here and cannot tell what changed before${left}.`]);
    else if (left) said.push(['joined', `potato: this session moved to ${root}, where potato measures from the moment it arrived${left}.`]);
  }
  if (cfg.error) {
    const mode = process.env.POTATO_MODE ? ' (the mode comes from POTATO_MODE, not the file)' : '';
    said.push([cfg.error, `potato: ${cfg.error}. Until it is fixed, potato uses its defaults for those settings${mode}.`]);
  }
  const { error, rules: own } = rules.loadRules(root);
  // A Stop with nothing to judge stays quiet; the session start has already said this.
  if (res.kind !== 'clean' && !detect.resolve(root, cfg).checks.length)
    said.push(['no checks', `potato: ${own.length ? "only potato's own rules were" : 'nothing was'} checked, because no lint, type or test command was found. /potato:init sets them up.`]);
  if (error) said.push([error, `potato: ${error}. Those rules are not being checked here, and CI fails until the file is fixed.`]);
  for (const s of slow) said.push([`slow ${s.id} ${s.file}`, `potato: ${s.message}. Until then CI fails wherever this happens.`]);
  const stale = rules.staleRunner(root);
  if (stale) said.push([`runner ${stale.have} ${stale.want}`, `potato: ${stale.message.replace('potato init', () => potato('init'))}`]);
  if (!said.length) return;
  const state = rt.loadSession(root, sid);
  state.noted = state.noted || [];
  const fresh = said.filter(([key]) => !state.noted.includes(key));
  if (!fresh.length) return;
  for (const [key] of fresh) state.noted.push(key);
  rt.saveSession(root, sid, state);
  res.out = { ...(res.out || {}), systemMessage: [res.out && res.out.systemMessage, ...fresh.map(([, msg]) => msg)].filter(Boolean).join('\n') };
}

const holds = (res) => !!(res.out && res.out.decision === 'block');

// One answer for the tree Claude is in and one it left. The later one decides, unless it had nothing to say.
function together(res, its, left) {
  if (!its.out) return res;
  const out = { ...res.out, ...its.out };
  const about = (text) => `In ${left}, a worktree this session changed and then left:\n${text}`;
  const join = (a, b) => [a, b && about(b)].filter(Boolean).join('\n');
  const said = join(res.out && res.out.systemMessage, its.out.systemMessage);
  if (said) out.systemMessage = said;
  if (out.reason) out.reason = `${about(out.reason)}\n\nThe files and checks above are in that worktree. Go back there to fix them.`;
  return { kind: its.kind === 'green' || its.kind === 'clean' ? res.kind : its.kind, out, detail: join(res.detail, its.detail) };
}

rt.run(async () => {
  const input = await rt.readStdin();
  const started = Date.now();
  const root = baselineRun.enter(input);
  const sid = input.session_id || 'none';
  const cfg = rt.loadConfig(root);
  // A loop stays with the tree it was started in, wherever its session is now.
  const loopRoot = [root, rt.homeRoot(root)].find((r) => loop.owns(loop.load(r), sid));
  const looping = !!loopRoot;
  const state = rt.loadSession(root, sid) || { mode: rt.defaultMode(cfg), prompts: 0, blocks: 0 };
  const joined = state.mode !== 'off' && (baselineRun.ensure(root, sid, state) || state.leftOut);
  const slow = [];
  let res = await gate(input, root, sid, cfg, looping, state, { started, slow });
  tellOnce(root, sid, cfg, res, joined, slow);
  // Moving to another worktree does not finish the work in the one that was left.
  for (const left of res.kind === 'off' ? [] : baselineRun.owed(root, sid)) {
    if (holds(res) || res.kind === 'waiting') break;
    const leftCfg = rt.loadConfig(left);
    const leftSlow = [];
    const its = await gate(input, left, sid, leftCfg, looping, rt.loadSession(left, sid), { started, slow: leftSlow, away: true });
    if (leftSlow.length) tellOnce(left, sid, leftCfg, its, null, leftSlow);
    if (!holds(its) && !['moved', 'waiting'].includes(its.kind)) baselineRun.settle(root, sid, left);
    res = together(res, its, left);
  }
  const out = looping ? loop.afterGate(loopRoot, sid, cfg, input, res) : res.out;
  if (out) rt.emit(out);
});
