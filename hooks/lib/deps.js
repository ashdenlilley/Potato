'use strict';
// The reuse ladder's enforceable rung: a new dependency is a decision, not a side effect.
// Parses dependency names out of manifests so "what did this change add?" has an exact answer.

const path = require('path');
const { parseJson } = require('./rules');
const { unredirected } = require('./shell');

function fromPackageJson(text) {
  let pkg;
  try {
    pkg = parseJson(text);
  } catch {
    return [];
  }
  const names = [];
  for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'])
    if (pkg && pkg[k] && typeof pkg[k] === 'object') names.push(...Object.keys(pkg[k]));
  return names;
}

function requirementName(line) {
  const t = line.replace(/#.*$/, '').trim();
  if (!t || t.startsWith('-')) return null;
  const m = t.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/);
  return m ? m[1].toLowerCase().replace(/[._]+/g, '-') : null;
}

function fromRequirements(text) {
  return text.split('\n').map(requirementName).filter(Boolean);
}

// Line-based TOML reading: enough for dependency tables and arrays, no full parser needed.
function fromToml(text, opts) {
  const names = [];
  let section = '';
  let inArray = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const header = line.match(/^\[+\s*([^\]]+?)\s*\]+$/);
    if (header) {
      section = header[1];
      inArray = false;
      const named = opts.tableHeader && section.match(opts.tableHeader);
      if (named) names.push(named[1]);
      continue;
    }
    if (inArray) {
      for (const m of line.matchAll(/["']([^"']+)["']/g)) {
        const n = requirementName(m[1]);
        if (n) names.push(n);
      }
      if (line.includes(']')) inArray = false;
      continue;
    }
    const kv = line.match(/^["']?([A-Za-z0-9_.-]+)["']?\s*=\s*(.*)$/);
    if (!kv) continue;
    if (opts.arraySection && opts.arraySection(section, kv[1])) {
      for (const m of kv[2].matchAll(/["']([^"']+)["']/g)) {
        const n = requirementName(m[1]);
        if (n) names.push(n);
      }
      inArray = kv[2].includes('[') && !kv[2].includes(']');
    } else if (opts.keySection && opts.keySection.test(section) && kv[1] !== 'python') {
      names.push(kv[1]);
    }
  }
  return names;
}

function fromPyproject(text) {
  return fromToml(text, {
    arraySection: (section, key) =>
      (section === 'project' && key === 'dependencies') ||
      section === 'project.optional-dependencies' ||
      section === 'dependency-groups' ||
      (section === 'tool.uv' && key === 'dev-dependencies'),
    keySection: /^tool\.poetry\.(.+\.)?(dev-)?dependencies$/,
  }).map((n) => n.toLowerCase().replace(/[._]+/g, '-'));
}

function fromCargo(text) {
  return fromToml(text, {
    keySection: /(^|\.)(dev-|build-)?dependencies$/,
    tableHeader: /(?:^|\.)(?:dev-|build-)?dependencies\.([A-Za-z0-9_-]+)$/,
  });
}

function fromGoMod(text) {
  const names = [];
  let block = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (/^require\s*\($/.test(line)) block = true;
    else if (block && line === ')') block = false;
    else {
      const m = block ? line.match(/^(\S+)\s+v\S+/) : line.match(/^require\s+(\S+)\s+v\S+/);
      if (m) names.push(m[1]);
    }
  }
  return names;
}

function parserFor(rel) {
  const base = path.posix.basename(rel);
  if (base === 'package.json') return fromPackageJson;
  if (base === 'pyproject.toml') return fromPyproject;
  if (base === 'Cargo.toml') return fromCargo;
  if (base === 'go.mod') return fromGoMod;
  if (/^requirements.*\.(txt|in)$/.test(base)) return fromRequirements;
  return null;
}

function isManifest(rel) {
  return !!parserFor(rel);
}

// Names present after but not before.
function added(rel, before, after) {
  const parse = parserFor(rel);
  if (!parse) return [];
  const had = new Set(parse(before || ''));
  return [...new Set(parse(after || ''))].filter((n) => !had.has(n));
}

const INSTALLERS = [
  { re: /^(?:npm)\s+(?:install|i|add)\b/, skip: 2 },
  { re: /^(?:pnpm|yarn|bun)\s+add\b/, skip: 2 },
  { re: /^(?:uv|poetry|cargo)\s+add\b/, skip: 2 },
  { re: /^uv\s+pip\s+install\b/, skip: 3 },
  { re: /^(?:pip|pip3)\s+install\b/, skip: 2 },
  { re: /^python3?\s+-m\s+pip\s+install\b/, skip: 4 },
  { re: /^go\s+get\b/, skip: 2 },
];

// Packages a shell command would add. `npm install` alone, `pip install -r` and `pip install -e .` add nothing new.
function installsIn(command) {
  const found = [];
  for (const seg of unredirected(String(command || '')).split(/[;|&\n]+/)) {
    const s = seg.trim().replace(/^(?:sudo\s+|\w+=\S+\s+)+/, '');
    const inst = INSTALLERS.find((i) => i.re.test(s));
    if (!inst) continue;
    const tokens = s.split(/\s+/).slice(inst.skip);
    let skipNext = false;
    for (const t of tokens) {
      if (skipNext) {
        skipNext = false;
        continue;
      }
      if (/^(-r|--requirement|-c|--constraint|-e|--editable|--index-url|-i|--extra-index-url|--target|-t|--prefix|--filter|-F|--group|--features)$/.test(t)) {
        skipNext = true;
        continue;
      }
      if (t.startsWith('-') || /^\.{1,2}(?:[/[]|$)/.test(t) || t.startsWith('/') || /^[<>$(]/.test(t)) continue;
      const name = t.replace(/^['"]|['"]$/g, '');
      if (!/^(pip|setuptools|wheel|npm|uv|poetry)(@|=|$)/.test(name)) found.push(name);
    }
  }
  return found;
}

module.exports = { isManifest, added, installsIn, fromPackageJson, fromPyproject, fromCargo, fromGoMod, fromRequirements };
