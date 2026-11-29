'use strict';
// Static analysis for the prose layer. Instructions rot silently: a path that no longer
// exists or a rule stated twice costs attention on every task and enforces nothing.

const fs = require('fs');
const path = require('path');

const RULE_WORDS = /\b(always|never|must(?:\s+not)?|do\s+not|don'?t|only\s+use|forbidden|banned|required)\b/i;

function proseFiles(root, cfg) {
  const out = [];
  for (const f of cfg.prose.files) if (fs.existsSync(path.join(root, f))) out.push(f);
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) walk(`${dir}/${e.name}`);
      else if (e.name.endsWith('.md')) out.push(`${dir}/${e.name}`);
    }
  };
  walk('.claude/rules');
  return [...new Set(out)];
}

function looksLikePath(token) {
  if (!/^[\w@.-]+(\/[\w@.-]+)+\/?$/.test(token)) return false;
  if (/^(https?:|www\.)/.test(token) || token.startsWith('@')) return false;
  const last = token.replace(/\/$/, '').split('/').pop();
  return token.endsWith('/') || /\.[A-Za-z0-9]{1,6}$/.test(last);
}

function refsIn(line) {
  const refs = [];
  for (const m of line.matchAll(/`([^`\s]+)`/g)) refs.push(m[1]);
  for (const m of line.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) refs.push(m[1]);
  return refs.map((r) => r.replace(/:\d+(-\d+)?$/, '')).filter(looksLikePath);
}

// findings: [{ file, line, id: 'dead-ref' | 'duplicate' | 'checkable' | 'over-budget', message }]
function lint(root, cfg, only) {
  const findings = [];
  const seen = new Map();
  for (const file of proseFiles(root, cfg)) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, file), 'utf8');
    } catch {
      continue;
    }
    const lines = text.split('\n');
    const report = !only || only === file;
    let fenced = false;
    lines.forEach((raw, i) => {
      if (/^\s*(```|~~~)/.test(raw)) {
        fenced = !fenced;
        return;
      }
      if (fenced) return;
      const n = i + 1;
      for (const ref of refsIn(raw)) {
        const target = ref.startsWith('./') || ref.startsWith('../') ? path.join(path.dirname(file), ref) : ref;
        if (!fs.existsSync(path.join(root, target)) && report)
          findings.push({ file, line: n, id: 'dead-ref', message: `\`${ref}\` does not exist. Fix the reference or delete the line; stale instructions mislead.` });
      }
      const norm = raw.replace(/^[\s>*+-]+|\d+\.\s+/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (norm.length >= 24 && !norm.startsWith('#')) {
        const first = seen.get(norm);
        if (first && report) findings.push({ file, line: n, id: 'duplicate', message: `Same line as ${first}. Say it once.` });
        else if (!first) seen.set(norm, `${file}:${n}`);
        if (RULE_WORDS.test(raw) && report)
          findings.push({ file, line: n, id: 'checkable', message: `Reads as a hard rule. Could a type, lint rule, test or \`potato rule add\` hold it instead? "${raw.trim().slice(0, 90)}"` });
      }
    });
    if (lines.length > cfg.prose.budget && report)
      findings.push({ file, line: 1, id: 'over-budget', message: `${lines.length} lines, budget ${cfg.prose.budget}. Move rules up the pyramid; do not add lines.` });
  }
  return findings;
}

const ERRORS = new Set(['dead-ref', 'duplicate']);

function format(findings) {
  return findings.map((f) => `${f.file}:${f.line}  [${f.id}] ${f.message}`).join('\n');
}

module.exports = { lint, format, proseFiles, ERRORS };
