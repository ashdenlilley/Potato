'use strict';
// With gate.preexisting = "report", the gate only blocks on failures the session caused. To know which
// those are, the checks run once when the session starts, in the background, and what was already
// failing is written down. Run as: node baseline.js <root> <session id>

const path = require('path');
const crypto = require('crypto');
const rt = require('./runtime');
const git = require('./git');
const detect = require('./detect');
const checks = require('./checks');

function file(root, sid) {
  return path.join(rt.stateDir(root), 'sessions', `${String(sid || 'none').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)}.baseline.json`);
}

function load(root, sid) {
  return rt.readJson(file(root, sid), null);
}

// Block until the background run has finished, or give up after `ms`.
function wait(root, sid, ms) {
  const until = Date.now() + ms;
  let b = load(root, sid);
  while (b && !b.done && Date.now() < until) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
    b = load(root, sid);
  }
  return b;
}

// Tracked content only: caches a test run leaves behind do not count as the tree having changed.
function trackedPrint(root) {
  return crypto.createHash('sha1').update(`${git.head(root)}\n${git.trackedDiff(root)}`).digest('hex');
}

function runBaseline(root, sid) {
  const cfg = rt.loadConfig(root);
  const plan = detect.resolve(root, cfg);
  const before = git.uncommitted(root).seen;
  const out = { done: false, clean: true, fpStart: git.fingerprint(root, []), startedAt: new Date().toISOString(), checks: {} };
  rt.writeJson(file(root, sid), out);
  const print = trackedPrint(root);
  for (const check of plan.checks) {
    const res = checks.runCheck(root, { ...check, name: `baseline ${check.name}` }, { timeout: cfg.gate.checkTimeout });
    // If the agent has started changing things, this run no longer describes "before".
    const tainted = trackedPrint(root) !== print || rt.readTouched(root, sid).length > 0;
    if (tainted) out.clean = false;
    out.checks[check.name] = { ok: res.ok, tainted, sig: res.sig || [] };
    rt.writeJson(file(root, sid), out);
  }
  out.done = true;
  out.fpEnd = git.fingerprint(root, []);
  const after = git.uncommitted(root);
  out.artefacts = after.dirty.filter((p) => before[p] !== after.seen[p]);
  rt.writeJson(file(root, sid), out);
  return out;
}

// For a session whose SessionStart never ran (the plugin was enabled partway through): measure from now on, and save
// it, or every hook would start again from the tree it is meant to judge. What is uncommitted now may be the user's,
// so it is left out as long as it stays as it is; files the edit hook recorded are the session's own and still owe
// a gate. Returns the paths left out, or null when the session already had its baseline.
function ensure(root, sid, state) {
  if (state.baseline) return null;
  const touched = rt.readTouched(root, sid);
  const { dirty, seen } = git.uncommitted(root, touched);
  state.startedAt = state.startedAt || new Date().toISOString();
  state.baseline = { head: git.head(root), dirty, seen };
  if (state.lastGreen === undefined) state.lastGreen = touched.length ? null : git.fingerprint(root, touched);
  rt.saveSession(root, sid, state);
  return dirty;
}

module.exports = { file, load, wait, runBaseline, ensure };

if (require.main === module) {
  try {
    runBaseline(process.argv[2], process.argv[3]);
  } catch (e) {
    process.stderr.write(`potato baseline: ${e && e.message}\n`);
  }
}
