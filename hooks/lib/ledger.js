'use strict';
// The ratchet. A correction opens locally; resolving it writes one committed file saying
// which pyramid layer now holds the lesson. One file per entry so parallel agents never conflict.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stateDir, mainRoot, readJson, writeJson } = require('./runtime');
const { loadRules } = require('./rules');
const asked = require('./asked');

const LAYERS = ['codebase', 'static', 'verification', 'prose', 'human'];

// Conservative on purpose: a miss costs nothing, a false hit costs the agent one dismiss command.
const CORRECTION = [
  // "No" also answers a question or declines an offer, so what follows has to put something right.
  /^\s*(?:no|nope)\b[\s,.!:;-]*(?:(?:don'?t|do not)\s(?!worry|bother|need)|never\b(?!\s?mind)|stop\b|always\b|use\b|wrong\b|revert\b|undo\b|not\s(?!yet|now|needed|necessary|really|at all)|(?:that|this|it)(?:'?s| is)?\s(?:wrong|incorrect|broken|not\s(?!needed|necessary|a problem|yet)|should)|i\s(?:said|told|meant|wanted|asked)\b|we\s(?:use|don'?t|never|always)\b)/i,
  /^\s*wrong\b/i,
  /^\s*stop[,.!]/i,
  /\b(i|we)\s+(already\s+|just\s+)?(told|said|asked|mentioned)\b/i,
  /\b(as|like)\s+i\s+(said|mentioned|told)\b/i,
  /\byou\s+(forgot|missed|broke|ignored|keep|shouldn'?t|should not|didn'?t|did not|weren'?t supposed)\b/i,
  /\bwhy\s+did\s+you\s+(not|delete|remove|change|edit|touch|break|ignore|skip|rewrite|drop|revert|rename|commit|push|disable)\b/i,
  /\b(that'?s|that is|this is|it'?s)\s+(wrong|incorrect|not right|not what|broken)\b/i,
  /\b(revert|undo)\s+(that|this|it|your|the)\b/i,
  /\bnot\s+what\s+i\s+(asked|wanted|meant)\b/i,
];

// A standing instruction. In a prompt that sets a new task it is one of that task's terms, not a correction.
const STANDING = [
  /\b(don'?t|do not|never|stop)\s+(ever\s+)?(use|using|do|doing|add|adding|write|writing|create|creating|put|make|making|call|calling|import|touch|edit|change|changing|remove|delete|commit|push|mock|skip|leave|hardcode|assume)\b/i,
  /\balways\s+(use|run|add|write|check|prefer|put|keep|ask|make|call|import)\b/i,
  /\b(use|prefer)\s+\S+(\s+\S+){0,3}\s+instead(\s+of)?\b/i,
];
const TASK = /^\s*(?:(?:ok(?:ay)?|good|great|thanks|now|next|then|please|also|and|(?:can|could|would|will) you|i(?:'d like| want| need)(?: you)? to|let'?s)[\s,]+)*(?:add|build|create|write|implement|make|set up|generate|design|develop|scaffold|refactor|rewrite|migrate|port|convert)\b/i;

// An instruction scoped to this one task is not a lesson for every later one.
const ONE_OFF = /\b(this time|for now|for the moment|(just )?this once|for today|for this (one|task|change|pr|commit|ticket|file)|in this (case|pr|change))\b/i;

function looksLikeCorrection(prompt) {
  const t = asked.own(prompt).replace(/’/g, "'").trim();
  if (!t || t.length > 2000 || t.startsWith('/') || t.startsWith('#')) return false;
  const all = t.split(/(?<=[.!?;])\s+|\n+/);
  const task = all.findIndex((s) => TASK.test(s));
  return all.some((s, i) => !ONE_OFF.test(s) && (CORRECTION.some((re) => re.test(s)) || ((task < 0 || i < task) && !/\?$/.test(s) && STANDING.some((re) => re.test(s)))));
}

// One place for all worktrees: a correction given in one is often resolved from another.
function openDir(root) {
  return path.join(stateDir(mainRoot(root)), 'open');
}

function ledgerDir(root) {
  return path.join(root, '.potato', 'ledger');
}

function newId() {
  return 'c-' + crypto.randomBytes(3).toString('hex');
}

// Deferred corrections wait in the repository, where a later session (or another machine) can find them.
function backlogDir(root) {
  return path.join(root, '.potato', 'backlog');
}

function openCorrection(root, sid, prompt, deferred) {
  const entry = { id: newId(), session: sid, at: new Date().toISOString(), prompt: asked.own(prompt).trim().slice(0, 300) };
  if (deferred) entry.deferred = true;
  writeJson(path.join(deferred ? backlogDir(root) : openDir(root), `${entry.id}.json`), entry, deferred);
  return entry;
}

function listBacklog(root) {
  let names;
  try {
    names = fs.readdirSync(backlogDir(root)).sort();
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith('.json'))
    .map((n) => readJson(path.join(backlogDir(root), n), null))
    .filter(Boolean);
}

function listOpen(root, sid) {
  let names;
  try {
    names = fs.readdirSync(openDir(root));
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith('.json'))
    .map((n) => readJson(path.join(openDir(root), n), null))
    .filter((e) => e && (!sid || e.session === sid));
}

function closeOpen(root, id) {
  if (!/^c-[0-9a-f]{6}$/.test(String(id))) return null;
  for (const dir of [openDir(root), backlogDir(root)]) {
    const file = path.join(dir, `${id}.json`);
    const entry = readJson(file, null);
    if (entry) {
      fs.rmSync(file, { force: true });
      return entry;
    }
  }
  return null;
}

// The ref must point at something real, or the "check" is just another promise.
function verifyRef(root, layer, ref) {
  if (layer === 'human') return null;
  if (!ref) return `--ref is required for layer "${layer}" (a file path, or rule:<id> for a potato rule).`;
  if (ref.startsWith('rule:')) {
    const id = ref.slice(5);
    return loadRules(root).rules.some((r) => r.id === id) ? null : `No potato rule "${id}" in .potato/rules.json.`;
  }
  return isProjectFile(root, ref) ? null : `--ref "${ref}" is not a file in this project.`;
}

function isProjectFile(root, ref) {
  const abs = path.resolve(root, String(ref).replace(/:\d+(-\d+)?$/, ''));
  if (path.relative(root, abs).startsWith('..') || path.isAbsolute(path.relative(root, abs))) return false;
  try {
    return fs.statSync(abs).isFile();
  } catch {
    return false;
  }
}

function resolve(root, opts) {
  const layer = String(opts.layer || '').toLowerCase();
  if (!LAYERS.includes(layer)) return { error: `--layer must be one of: ${LAYERS.join(', ')}.` };
  if (!opts.lesson) return { error: '--lesson "<one line: what must not happen again>" is required.' };
  if ((layer === 'prose' || layer === 'human') && !opts.whyNot)
    return {
      error: `Layer "${layer}" is the expensive end of the pyramid. Add --why-not "<why no type, lint rule or test can hold this>", or promote it higher.`,
    };
  const refError = verifyRef(root, layer, opts.ref);
  if (refError) return { error: refError };
  const open = opts.id ? closeOpen(root, opts.id) : null;
  const id = opts.id || newId();
  const date = new Date().toISOString().slice(0, 10);
  const entry = { id, date, layer, lesson: String(opts.lesson).slice(0, 400), ref: opts.ref || null };
  if (opts.whyNot) entry.whyNot = String(opts.whyNot).slice(0, 400);
  if (open) entry.correction = open.prompt;
  writeJson(path.join(ledgerDir(root), `${date}-${id}.json`), entry, true);
  return { entry };
}

function dismiss(root, id) {
  return closeOpen(root, id);
}

function list(root) {
  let names;
  try {
    names = fs.readdirSync(ledgerDir(root)).sort();
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith('.json'))
    .map((n) => readJson(path.join(ledgerDir(root), n), null))
    .filter(Boolean);
}

function stats(root) {
  const entries = list(root);
  const byLayer = Object.fromEntries(LAYERS.map((l) => [l, 0]));
  for (const e of entries) if (e.layer in byLayer) byLayer[e.layer]++;
  const enforced = byLayer.codebase + byLayer.static + byLayer.verification;
  return { total: entries.length, byLayer, enforced, share: entries.length ? Math.round((enforced / entries.length) * 100) : null };
}

function debtDir(root) {
  return path.join(root, '.potato', 'debt');
}

// A shortcut is fine when it is written down with the condition that ends it.
function addDebt(root, opts) {
  const what = String(opts.what || '').trim();
  const upgrade = String(opts.upgrade || '').trim();
  if (what.length < 10) return { error: '--what "<the shortcut taken or the check left red>" is required.' };
  if (!upgrade) return { error: '--upgrade "<the condition under which this must be fixed>" is required.' };
  if (opts.ref && !isProjectFile(root, opts.ref)) return { error: `--ref "${opts.ref}" is not a file in this project.` };
  const date = new Date().toISOString().slice(0, 10);
  const entry = { id: 'd-' + crypto.randomBytes(3).toString('hex'), date, what: what.slice(0, 400), upgrade: upgrade.slice(0, 300), ref: opts.ref || null };
  if (opts.auto) entry.auto = true;
  if (opts.accepts) entry.accepts = opts.accepts; // read by rules.acceptedIn
  writeJson(path.join(debtDir(root), `${date}-${entry.id}.json`), entry, true);
  return { entry };
}

function listDebt(root) {
  let names;
  try {
    names = fs.readdirSync(debtDir(root)).sort();
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith('.json'))
    .map((n) => readJson(path.join(debtDir(root), n), null))
    .filter(Boolean);
}

function payDebt(root, id) {
  if (!/^d-[0-9a-f]{6}$/.test(String(id))) return null;
  let names;
  try {
    names = fs.readdirSync(debtDir(root));
  } catch {
    return null;
  }
  const name = names.find((n) => n.endsWith(`-${id}.json`));
  if (!name) return null;
  const entry = readJson(path.join(debtDir(root), name), null);
  fs.rmSync(path.join(debtDir(root), name), { force: true });
  return entry;
}

module.exports = { addDebt, listDebt, payDebt, listBacklog, LAYERS, looksLikeCorrection, openCorrection, listOpen, resolve, dismiss, list, stats, ledgerDir };
