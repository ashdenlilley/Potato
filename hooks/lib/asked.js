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

// The person's own words: not what they pasted, quoted or fenced, nor what Claude Code put in a tag for them. A paste can
// hold a closing tag of its own, so a tag runs to the last one.
function own(prompt) {
  return String(prompt || '')
    .replace(/<([a-z]+[_-][\w-]*)\b[^>]*>(?:[\s\S]*<\/\1\b[^>]*>|[\s\S]*$)/gi, '\n')
    .replace(/^[ \t]*(`{3,}|~{3,})[\s\S]*?(?:^[ \t]*\1|$(?![\s\S]))/gm, '')
    .replace(/^\s*>.*$/gm, '');
}

const TESTS = '(?:(?:any|the|new|more|unit|automated) )*tests?';
const TAIL = '(?: (?:or \\w+|please|thanks|needed|necessary|required|at all|yet|for now|for (?:this|it)(?: one)?|this time))*$';
const NO_TESTS = new RegExp(
  '^(?:(?:and|but|so|also|just|please|with) )*(?:' +
    [
      `(?:no|without) ${TESTS}`,
      `(?:don't|do not|no need to) (?:write|add|create|include|bother (?:with|writing|adding)|need|worry about) ${TESTS}`,
      `we don't need ${TESTS}`,
      `skip (?:writing |adding )?(?:any )?tests`,
      `(?:tests? (?:are|is)(?:n't| not)|no tests? (?:are|is)) (?:needed|necessary|required|wanted)`,
      `no need for ${TESTS}`,
      `(?:build|make|write|add|create|implement|do|fix|change|sketch|hack|prototype|try|give|put)\\b.* (?:with no|without) ${TESTS}`,
    ].join('|') +
    `)${TAIL}`
);
const WANTS_TESTS = /\b(?:add|write|create|include|restore|bring back)\b/;

// true when the prompt says no tests are wanted ("quick prototype, no tests please"), false when it asks for some,
// null when it says neither. Only a clause that says that and nothing else counts: "there are no tests here" is a remark.
function noTests(prompt) {
  const text = own(prompt).toLowerCase().replace(/’/g, "'");
  for (const s of text.split(/(?<=[.!?;:])\s+|\n+/)) {
    if (/\?\s*$/.test(s)) continue;
    if (s.split(/[,;:()]| - | – | — /).some((c) => NO_TESTS.test(c.replace(/[.!]+\s*$/, '').replace(/\s+/g, ' ').trim()))) return true;
  }
  return asks(text, WANTS_TESTS, /\btests?\b/) ? false : null;
}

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

// "Set POTATO_MODE to advise", "disable the potato plugin": what would switch potato off, as what the verb is about.
function switchOff(prompt, name) {
  const the = "\\s+(?:(?:the|our|my|this)\\s+)*[\"'`]?";
  if (name !== 'potato') return asks(prompt, CHANGE, new RegExp(`${CHANGE.source}${the}(?:env\\.)?${name.toLowerCase()}\\b`));
  const verb = /\b(?:turn off|switch off|disable|uninstall|remove)\b/;
  return asks(prompt, verb, new RegExp(`${verb.source}${the}potato(?:@[\\w-]+)?["'\`]?(?: gate)?(?: plugin\\b|\\s*$|[,.!]| (?:in|for|from|here)\\b)`));
}

// What is removed runs from the verb to the first of these. After it, a name says where, why or what else.
const WORD =
  "(?!(?:from|in|into|inside|within|across|of|for|to|on|at|by|with|using|that|which|where|so|because|since|when|until|if|while|then|but|before|after|not|don't|never|no|without|keep|leave|except)(?![\\w-]))[^\\s,]+";
const JOINED = `(?:,\\s*(?:and\\s+)?|\\s+(?:and|plus|as well as|along with|together with)\\s+)(?:(?:all(?: of)?\\s+)?(?:(?:its|their|the|all|any|these|those|our|my)\\s+(?:${WORD}\\s+){0,3}?)?)`;
const KIND = '(?:\\s+(?:files?|suites?|cases?|modules?|director(?:y|ies)|folders?|dirs?))?';
const ENDS = '\\s*(?:$|[,.;:)!?]|(?:and|for|that|which|in|of|from|under|covering|too|as|because|since|now|entirely|completely|then|but|if|they|we|it|so|to|when|with|before|after|or)\\b)';

// "Remove export_v1 and its tests", or a removal of the test file by name. The tests have to be what is removed:
// "remove the console.log calls from the tests" is not a yes to deleting them.
function testDeletion(prompt, rel) {
  const base = path.posix.basename(rel);
  const file = `(?:[^\\s,]*[^\\s,a-z0-9_.-])?${esc((base.includes('.') ? base : rel).toLowerCase())}`; // a folder's own name may be any word
  const removed = `(?:(?:[\\s,]+${WORD})*?${JOINED}|(?:\\s+(?!and\\s)${WORD})*?\\s+)`;
  return asks(prompt, REMOVE, new RegExp(`${REMOVE.source}(?:\\s+all of)?${removed}["'\`(]*(?:tests?|${file})\\/?["'\`]*${KIND}(?=${ENDS})`));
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

module.exports = { own, noTests, configChange, sectionChange, switchOff, testDeletion, dependency, packageName };
