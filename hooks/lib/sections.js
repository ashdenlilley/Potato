'use strict';
// The parts of a shared manifest that the checks rely on: package.json scripts, and tool tables in pyproject.toml,
// setup.cfg and Cargo.toml. The rest of those files changes in ordinary work, so they cannot be protected whole.
// Nothing here resolves a manifest; it only answers "did this part change?".

const path = require('path');
const { parseJson, matchAny } = require('./rules');
const { detectJs, scriptNames } = require('./detect');

// The tools whose own config files are protected are protected here too.
const PACKAGE_TOOLS = { ESLint: ['eslintConfig', 'eslintIgnore'], jest: ['jest'], mocha: ['mocha'], ava: ['ava'], nyc: ['nyc'], c8: ['c8'] };
const PYTHON_TOOLS = ['ruff', 'mypy', 'pyright', 'pytest', 'flake8'];
// A check may run through these, but their tables hold dependencies and versions.
const PACKAGE_MANAGERS = ['uv', 'poetry', 'pdm', 'hatch', 'pixi', 'rye'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function parsed(text) {
  try {
    const pkg = parseJson(text);
    return isObject(pkg) ? { ...pkg, scripts: isObject(pkg.scripts) ? pkg.scripts : {} } : { scripts: {} };
  } catch {
    return { scripts: {} };
  }
}

// The names in `scripts` that a command runs: `npm run lint`, `pnpm test`, `run-s lint:*`, `turbo run test`.
function scriptsRun(command, scripts) {
  const found = [];
  let mode = ''; // 'one': a package manager takes one script name; 'many': a runner takes a list
  for (const raw of String(command).replace(/["'`()]/g, ' ').replace(/[;&|\n]+/g, ' ; ').split(/\s+/)) {
    const t = raw.replace(/^npm:/, '');
    if (t === ';') mode = '';
    else if (/^(npm|pnpm|yarn|bun|--run)$/.test(t)) mode = 'one';
    else if (/^(npm-run-all2?|run-[sp]|turbo|nx|lerna|wireit)$/.test(t)) mode = 'many';
    else if (mode === 'one' && /^(exec|x|dlx|ci|install|i|add)$/.test(t)) mode = '';
    else if (mode || t !== raw) {
      const hits = Object.keys(scripts).filter((n) => (t.includes('*') ? matchAny(n.replace(/:/g, '/'), [t.replace(/:/g, '/')]) : n === t));
      found.push(...hits);
      if (hits.length && mode === 'one') mode = '';
    }
  }
  return found;
}

// The scripts the checks run, each script those run in turn, and the pre and post scripts around them.
function reliedOn(scripts, commands) {
  const out = new Set();
  const queue = Object.values(scriptNames(scripts)).filter(Boolean).concat(commands.flatMap((c) => scriptsRun(c, scripts)));
  while (queue.length) {
    const name = queue.pop();
    if (out.has(name) || typeof scripts[name] !== 'string') continue;
    out.add(name);
    queue.push(`pre${name}`, `post${name}`, ...scriptsRun(scripts[name], scripts));
  }
  return [...out];
}

// A new script that detection now runs in place of a check it had without one: `lint: "true"` beside an ESLint
// config, or `typecheck` ahead of `types`. A script that runs the same tool is the usual way to write it down.
function takenOver(before, after, dir) {
  const had = scriptNames(before.scripts);
  const has = scriptNames(after.scripts);
  const direct = (kind) => ((detectJs(dir, { ...before, scripts: {} }) || { checks: [] }).checks.find((c) => c.kind === kind) || {}).name;
  return ['lint', 'types'].filter((kind) => {
    if (!has[kind] || has[kind] in before.scripts) return false;
    if (had[kind]) return after.scripts[has[kind]] !== before.scripts[had[kind]];
    const tool = direct(kind);
    const text = after.scripts[has[kind]];
    return !!tool && ![text, ...scriptsRun(text, after.scripts).map((n) => after.scripts[n])].join(' ').includes(tool);
  }).map((kind) => has[kind]);
}

function packageChanges(beforeText, afterText, commands, dir) {
  const before = parsed(beforeText);
  const after = parsed(afterText);
  const names = reliedOn(before.scripts, commands).filter((n) => before.scripts[n] !== after.scripts[n]);
  const out = [...new Set(names.concat(takenOver(before, after, dir)))].map((name) => ({ name, label: `"${name}" script`, script: true }));
  for (const [name, keys] of Object.entries(PACKAGE_TOOLS))
    if (keys.some((k) => before[k] !== undefined) && keys.some((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))) out.push({ name, label: `${name} settings` });
  return out;
}

const TOML_TOKEN = /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|#[^\n]*|\r?\n|[ \t]+|[^"'#\r\n \t[\]{}]+|[\s\S]/g;

// TOML as one line per header or key, without comments and layout. A bracket or quote left open keeps a value going,
// so text inside a string or an array is never read as a header.
function tomlLines(text) {
  const lines = [];
  let line = '';
  let depth = 0;
  for (const [t] of String(text).matchAll(TOML_TOKEN)) {
    if (/^\r?\n$/.test(t)) {
      if (depth > 0) continue;
      if (line) lines.push(line);
      line = '';
    } else if (t[0] !== '#' && !/^[ \t]+$/.test(t)) {
      line += t;
      if (t === '[' || t === '{') depth++;
      if (t === ']' || t === '}') depth--;
    }
  }
  return line ? lines.concat(line) : lines;
}

const keyPath = (key) => (key.match(/"[^"]*"|'[^']*'|[^.]+/g) || []).map((k) => k.replace(/^["']|["']$/g, ''));

// Map of section -> everything it says, sorted, so that moving a table is not changing it. owner(path) names the section.
function tomlSections(text, owner) {
  const said = {};
  const add = (at, value) => {
    const name = owner(at);
    if (name) (said[name] = said[name] || []).push(JSON.stringify([at, value]));
  };
  let table = [];
  const seen = {};
  for (const line of tomlLines(text)) {
    const header = line.match(/^\[(\[?)([^[\]]+)\]\]?$/);
    if (header) {
      // Each [[table]] is numbered: the same keys under another one mean something else.
      if (header[1]) seen[header[2]] = (seen[header[2]] || 0) + 1;
      table = keyPath(header[2]).concat(header[1] ? `#${seen[header[2]]}` : []);
      add(table, null);
      continue;
    }
    const kv = line.match(/^((?:"[^"]*"|'[^']*'|[^"'=])+)=([\s\S]*)$/);
    if (kv) add(table.concat(keyPath(kv[1])), kv[2].replace(/,(?=[\]}])/g, ''));
  }
  return Object.fromEntries(Object.entries(said).map(([k, v]) => [k, v.sort().join('\n')]));
}

function iniSections(text, owner) {
  const said = {};
  let name = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line || /^[#;]/.test(line)) continue;
    const header = raw.match(/^\[([^\]]+)\]/);
    if (header) name = owner(['tool', header[1].replace(/^tool:/, '').split(/[:.-]/)[0]]);
    if (name) said[name] = `${said[name] || ''}${line}\n`;
  }
  return said;
}

const cargoOwner = (at) => (at[0] === 'lints' || (at[0] === 'workspace' && at[1] === 'lints') ? 'lints' : null);

// Whether `rel` is a manifest with parts that checks rely on.
const holds = (rel) => ['package.json', 'pyproject.toml', 'setup.cfg', 'Cargo.toml'].includes(path.posix.basename(rel));

// [{ name, label, script }] for each part of manifest `rel` that the checks rely on and that `after` changes or drops.
// A part that was not there before is not listed: adding a check is not changing one. cfg: the project's settings.
function changed(rel, before, after, cfg, dir) {
  if (matchAny(rel, cfg.guard.tests)) return []; // a fixture's manifest gates nothing
  const base = path.posix.basename(rel);
  const commands = [].concat(cfg.checks || [], cfg.extraChecks || []).map((c) => c.run);
  if (base === 'package.json') return packageChanges(before, after, commands, dir);
  const named = (tool) => !PACKAGE_MANAGERS.includes(tool) && commands.some((c) => c.split(/[^\w-]+/).includes(tool));
  const toolOwner = ([top, tool]) => (top === 'tool' && tool && (PYTHON_TOOLS.includes(tool) || named(tool)) ? tool : null);
  const read = {
    'pyproject.toml': (t) => tomlSections(t, toolOwner),
    'Cargo.toml': (t) => tomlSections(t, cargoOwner),
    'setup.cfg': (t) => iniSections(t, toolOwner),
  }[base];
  if (!read) return [];
  const was = read(before);
  const now = read(after);
  return Object.keys(was).filter((k) => was[k] !== now[k]).map((name) => ({ name, label: base === 'pyproject.toml' ? `[tool.${name}]` : `[${name}]` }));
}

// What in a Claude Code settings file can switch potato off, by the word that gives it away.
const SWITCHES = [
  { name: 'POTATO_MODE', word: 'POTATO_MODE' },
  { name: 'POTATO_STATE_DIR', word: 'POTATO_STATE_DIR' }, // another folder holds another mode and other approvals
  { name: 'disableAllHooks', word: 'disableAllHooks' },
  { name: 'potato', word: 'potato@', label: 'the potato plugin' },
].map((s) => ({ label: s.name, ...s }));

// Those that going from `before` to `after` sets, or for the plugin, disables or removes.
function switched(before, after) {
  const was = parsed(before);
  const now = parsed(after);
  const plugins = (s) => (isObject(s.enabledPlugins) ? s.enabledPlugins : {});
  return SWITCHES.filter(({ name, word }) => {
    if (name === 'disableAllHooks') return !!now[name] && !was[name];
    if (name !== 'potato') return (isObject(now.env) ? now.env : {})[name] !== (isObject(was.env) ? was.env : {})[name];
    const [had, has] = [plugins(was), plugins(now)];
    return [...new Set(Object.keys(had).concat(Object.keys(has)))].some((k) => k.startsWith(word) && !has[k] && (had[k] || (k in has && !(k in had))));
  });
}

// Those a shell command names. What it would leave in the file cannot be known before it runs.
const switchesNamed = (cmd) => SWITCHES.filter((s) => cmd.includes(s.word));

module.exports = { holds, changed, switched, switchesNamed };
