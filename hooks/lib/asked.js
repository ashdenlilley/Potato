'use strict';
// What the human's prompt for this turn already approves. A guard asks in order to get a human's yes.
// When the prompt itself asks for the thing by name, the yes was given before the work began, and an
// unattended session has nobody else to ask. Reads the prompt only: mentioning a file is not asking
// for it to change, and anything after a negation in the same sentence is not asked for.

const path = require('path');

const NEGATION = /\b(?:don'?t|do not|never|without|not|no|avoid|keep|leave|except)\b/;
const REMOVE = /\b(?:remove|delete|drop|get rid of|rip out|prune|retire)\b/;
const CHANGE =
  /\b(?:turn (?:on|off)|enable|disable|add|update|change|edit|set|configure|modify|tighten|loosen|relax|raise|lower|bump|switch|migrate|rewrite|fix|remove|delete|drop|put|move|rename|replace|extend|include|exclude|ignore|allow)\b/;
const ADOPT = /\b(?:use|using|add|install|adopt|switch to|migrate to|move to|pull in|bring in|depend on|import|upgrade to|with|via)\b/;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function sentences(prompt) {
  return String(prompt || '').toLowerCase().replace(/’/g, "'").split(/[.!?;:]\s+|\n+/);
}

// Some sentence has the verb and then-or-before the name, with no negation ahead of the name.
function asks(prompt, verb, name) {
  return sentences(prompt).some((s) => {
    const m = s.match(name);
    return !!m && verb.test(s) && !NEGATION.test(s.slice(0, m.index));
  });
}

function fileName(rel) {
  const base = path.posix.basename(String(rel)).toLowerCase();
  return new RegExp(`(?:^|[^a-z0-9_.-])${esc(base)}(?![a-z0-9_-]|\\.[a-z0-9])`);
}

// "Turn on bugbear in ruff.toml": the check config named, with a verb that changes it.
function configChange(prompt, rel) {
  return asks(prompt, CHANGE, fileName(rel));
}

// "Change the test script to vitest", "loosen the ruff config", "turn on bugbear for ruff in pyproject.toml". The script or
// tool has to be what the verb is about: "run the lint command and fix the errors" asks for no change to the command.
function sectionChange(prompt, rel, section) {
  const name = `["'\`]?${esc(section.name.toLowerCase())}(?![\\w:-])["'\`]?`;
  const other = `["'\`]?[\\w:-]+["'\`]?`;
  const verb = `${CHANGE.source}\\s+(?:(?:the|our|my|its|this|existing|current)\\s+)*`;
  if (section.script) {
    const spoken = `(?:${other} and )?${name}(?: and ${other})? (?:scripts?|commands?)\\b|(?:npm )?scripts?[. ]${name}`;
    return asks(prompt, CHANGE, new RegExp(`${verb}(?:${spoken})`));
  }
  const file = `["'\`]?${esc(path.posix.basename(rel).toLowerCase())}`;
  return (
    asks(prompt, CHANGE, new RegExp(`${verb}\\[?(?:tool\\.)?${name}\\]? (?:config|configuration|settings|section|table|options)\\b`)) ||
    asks(prompt, CHANGE, new RegExp(`(?:^|[^\\w-])${name} (?:in|of) ${file}|(?:^|[^\\w.])tool\\.${name}`))
  );
}

// "Remove export_v1 and its tests", or a removal that names the test file. Naming a test is not enough.
function testDeletion(prompt, rel) {
  const after = (name) => new RegExp(`${REMOVE.source}.*?${name.source}`);
  return asks(prompt, REMOVE, after(/\btests?\b/)) || asks(prompt, REMOVE, after(fileName(rel)));
}

function packageName(spec) {
  return String(spec)
    .toLowerCase()
    .replace(/^(@?[^@=<>~!^\s[]+).*$/, '$1')
    .replace(/_/g, '-');
}

// "Use the python-dateutil package": the dependency named, with a verb that adopts it.
function dependency(prompt, spec) {
  const name = packageName(spec);
  if (name.length < 2) return false;
  const re = new RegExp(`(?:^|[^a-z0-9@/-])${esc(name)}(?![a-z0-9]|-[a-z0-9])`);
  return asks(String(prompt || '').replace(/_/g, '-'), ADOPT, re);
}

module.exports = { configChange, sectionChange, testDeletion, dependency, packageName };
