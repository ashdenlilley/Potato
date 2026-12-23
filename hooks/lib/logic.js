'use strict';
// Whether an edit to a source file can have changed what the code does, for the test rule. Three kinds cannot:
// comments and blank lines, type annotations that are gone when the code runs, and whole top-level functions taken
// away with nothing put in their place. There is no parser here, so everything errs one way: a file that cannot be
// read with certainty, or a change that fits none of the three, counts as logic.

const crypto = require('crypto');
const path = require('path');
const git = require('./git');
const rules = require('./rules');

// Single-file components and notebooks hold several languages, so they are not here: any change to one is logic.
const LANG = { '.js': 'js', '.jsx': 'js', '.mjs': 'js', '.cjs': 'js', '.ts': 'ts', '.tsx': 'ts', '.mts': 'ts', '.cts': 'ts', '.py': 'py', '.pyi': 'py', '.go': 'go', '.rs': 'rs' };
// Comments that a compiler, bundler or interpreter acts on.
const DIRECTIVE = /^\/\/(?:go:|export )|^(?:\/\/|\/\*+|#)\s*(?:\+build|@jsx|@ts-|@vite|@__|#__|webpack|sourceMappingURL|# sourceMappingURL|.*coding[:=])/;
const REGEX = /\/(?:[^/\\\n[*]|\\.|\[(?:[^\]\\\n]|\\.)*\])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])*\/[a-z]*/y;
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{;+\-*%~^<>]|\b(?:return|typeof|case|in|of|do|else|void|delete|instanceof|new|throw|await|yield))$/;
const STRING = { "'": /'(?:[^'\\\n]|\\[\s\S])*'/y, '"': /"(?:[^"\\\n]|\\[\s\S])*"/y };
const RUST = { "'": /'(?:[^'\\\n]|\\(?:u\{[^}]*\}|x..|.))'/uy, '"': /"(?:[^"\\]|\\[\s\S])*"/y, r: /r(#*)"[\s\S]*?"\1/y };
const OPEN = '([{';
const CLOSE = ')]}';
const MARK = /\ue000(\d+)\ue001/g; // a literal, taken out so that nothing in it is read as code

class Unsure extends Error {}
const unsure = () => {
  throw new Unsure();
};

// { code, lits }: the text without comments, blank lines or trailing space, each literal replaced by a MARK.
function lex(source, lang) {
  if (source.length > 150000) unsure();
  const text = source.replace(/^\ufeff/, '').replace(/\r\n/g, '\n');
  if (/[\ue000\ue001]/.test(text) || (lang === 'go' && /import\s*(?:\(\s*)?"C"/.test(text))) unsure();
  const js = lang === 'js' || lang === 'ts';
  const jsx = js && /<\/|\/>/.test(text);
  const lits = [];
  let out = '';
  let i = 0;
  const match = (re) => {
    re.lastIndex = i;
    const m = re.exec(text);
    return m && m[0];
  };
  const tail = () => out.slice(-400);
  const literal = (s) => {
    out += `\ue000${lits.push(s || unsure()) - 1}\ue001`;
    i += s.length;
  };
  const comment = (end) => {
    if (end < 0) unsure();
    const s = text.slice(i, end);
    if (DIRECTIVE.test(s)) return literal(s);
    // Between JSX tags // and /* are text on the page, and { } or a tag in it is code.
    if (jsx && !/\{\s*$/.test(tail()) && /[{<]/.test(s.replace(/@\w+\s+\{[^{}<]*\}/g, ''))) unsure();
    out += s.includes('\n') ? '\n' : ' ';
    i = end;
  };
  const eol = () => (text.indexOf('\n', i) + 1 || text.length + 1) - 1;

  // To the end of the text, or to the } that closes a template's ${.
  const scan = (inner) => {
    let depth = 0;
    let open = 0; // Python: open brackets, so a string on a line of its own inside them is not a docstring
    while (i < text.length) {
      const c = text[i];
      const two = text.slice(i, i + 2);
      if (inner && c === '{') depth++;
      if (inner && c === '}' && !depth--) return;
      if (lang === 'py') {
        if (OPEN.includes(c)) open++;
        else if (CLOSE.includes(c)) open--;
        if (c === '#') comment(eol());
        else if (c === '"' || c === "'") {
          const three = text.startsWith(c.repeat(3), i);
          const s = match(three ? (c === '"' ? /"""(?:[^\\]|\\[\s\S])*?"""/y : /'''(?:[^\\]|\\[\s\S])*?'''/y) : STRING[c]) || unsure();
          if (/(?:^|\W)[a-z]?f[a-z]?$/i.test(tail()) && s.split('{').length !== s.split('}').length) unsure(); // f"{x["#"]}"
          const alone = !open && /(?:^|[^\\]\n|^\n)[ \t]*$/.test(tail()) && /^[ \t]*(?:#|\n|$)/.test(text.slice(i + s.length, i + s.length + 80));
          if (alone && !s.includes('>>>') && !/__doc__|docopt/.test(text)) i += s.length; // a docstring that nothing here reads
          else literal(s);
        } else (out += c), i++;
        continue;
      }
      if (two === '//' || (js && !i && two === '#!')) comment(eol());
      else if (two === '/*') {
        let end = text.indexOf('*/', i + 2) + 2;
        if (lang === 'rs') {
          const re = /\/\*|\*\//g;
          re.lastIndex = i;
          let nested = 0;
          for (let m; (m = re.exec(text)); ) if (!(nested += m[0] === '/*' ? 1 : -1)) break;
          end = nested ? 1 : re.lastIndex;
        }
        comment(end < 2 ? -1 : end);
      } else if (c === '`' && js) template();
      else if (c === '`' && lang === 'go') literal(match(/`[^`]*`/y));
      else if (lang === 'rs' && c === 'r' && !/\w$/.test(tail()) && match(RUST.r)) literal(match(RUST.r));
      else if (lang === 'rs' && c === "'" && !match(RUST[c])) (out += c), i++; // a lifetime
      else if (c === '"' || c === "'") literal(match((lang === 'rs' ? RUST : STRING)[c]));
      else if (c === '/' && js && !(jsx && (text[i + 1] === '>' || out.endsWith('<')))) slash();
      else (out += c), i++;
    }
    if (inner) unsure();
  };

  // Kept whole, the code in its ${ } included; that code is read only to find where the template ends.
  const template = () => {
    const from = i++;
    const [had, n] = [out, lits.length];
    while (text[i] !== '`') {
      if (i >= text.length) unsure();
      if (text[i] === '\\') i += 2;
      else if (text.startsWith('${', i)) {
        i += 2;
        out = '';
        scan(true);
        i++;
      } else i++;
    }
    const whole = text.slice(from, i + 1);
    out = had;
    lits.length = n;
    i = from;
    literal(whole);
  };

  // Division or a regular expression. After ) or } or ++ it can be either, so only a line with nothing to confuse is read.
  const slash = () => {
    const before = tail().trimEnd();
    const either = /[)}]$|\+\+$|--$/.test(before);
    if (!either && BEFORE_REGEX.test(before)) return literal(match(REGEX));
    if (either && !/^[^/\n'"`[\\]*(?:\/[/*]|\n|$)/.test(text.slice(i + 1, eol() + 1)) && text.slice(i + 1, eol()).includes('/')) unsure();
    out += '/';
    i++;
  };
  scan(false);
  const code = out
    .split('\n')
    .map((l) => l.match(/^[ \t]*/)[0] + l.trim().replace(/[ \t]+/g, ' '))
    .filter((l) => l.trim())
    .join('\n');
  return { code, lits };
}

// Past the bracket that closes the one at `at`; -1 when there is none.
function past(s, at) {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (OPEN.includes(s[i])) depth++;
    else if (CLOSE.includes(s[i]) && !--depth) return i + 1;
  }
  return -1;
}

// Past the > that closes the < at `at`, in a TypeScript type.
function pastAngle(s, at) {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (OPEN.includes(s[i])) {
      i = past(s, i) - 1;
      if (i < 0) return -1;
    } else if (s[i] === '<') depth++;
    else if (s[i] === '>' && s[i - 1] !== '=' && !--depth) return i + 1;
    else if (s[i] === ';') return -1;
  }
  return -1;
}

// Where the TypeScript type that starts at `at` ends; -1 when it is not one this can follow.
function pastType(s, at) {
  let i = at;
  for (let wants = true; ; ) {
    const gap = s.slice(i).match(/^\s*/)[0];
    const c = s[i + gap.length];
    const word = s.slice(i + gap.length).match(/^(?:[\w$.]+|-\d+|\ue000\d+\ue001)/);
    if (wants) {
      i += gap.length;
      if (c && OPEN.includes(c)) i = past(s, i);
      else if (c === '<') i = pastAngle(s, i);
      else if (c === '|' || c === '&') i++;
      else if (word) i += word[0].length;
      else return -1;
      if (i < 0) return -1;
      wants = c === '<' || c === '|' || c === '&' || (!!word && /^(?:keyof|typeof|readonly|unique|infer|asserts|new|abstract)$/.test(word[0]));
    } else if (c === '[' && !gap) i = past(s, i);
    else if (c === '<' && !gap) i = pastAngle(s, i);
    else if (c === '|' || c === '&') (i += gap.length + 1), (wants = true);
    else if (s[i - 1] === ')' && s.startsWith('=>', i + gap.length)) (i += gap.length + 2), (wants = true);
    else if (word && /^(?:extends|is)$/.test(word[0])) (i += gap.length + word[0].length), (wants = true);
    else return i;
    if (i < 0) return -1;
  }
}

// Where a Python annotation ends. One that calls something runs when the function is defined.
function pastHint(s, at) {
  let i = at;
  for (; i < s.length && !',=:'.includes(s[i]); i++) {
    if (s[i] === '(') return -1;
    if (OPEN.includes(s[i])) {
      const end = past(s, i);
      if (end < 0 || s.slice(i, end).includes('(')) return -1;
      i = end - 1;
    }
  }
  return i;
}

// A parameter list without its types, on one line; null when any part of it is not plainly a parameter.
function untyped(list, lang) {
  const out = [];
  for (let i = 0; list.slice(i).trim(); i++) {
    const m = list.slice(i).match(lang === 'py' ? /^\s*(\*{0,2}\w+|\*|\/)\s*/ : /^\s*((?:(?:public|private|protected|readonly|override) )*(?:\.\.\.)?(?:[\w$]+|(?=[{[])))\s*/);
    if (!m) return null;
    let name = m[1];
    i += m[0].length;
    if (lang !== 'py' && '{['.includes(list[i] || ' ')) {
      const end = past(list, i);
      if (end < 0) return null;
      name += list.slice(i, end);
      i = end + list.slice(end).match(/^\s*/)[0].length;
    }
    if (lang !== 'py' && list[i] === '?') i++;
    if (list[i] === ':') i = (lang === 'py' ? pastHint : pastType)(list, i + 1);
    if (i < 0) return null;
    i += list.slice(i).match(/^\s*/)[0].length;
    if (list[i] === '=' && list[i + 1] !== '>') {
      const from = i + 1;
      while (i < list.length && list[i] !== ',') {
        const end = OPEN.includes(list[i]) ? past(list, i) : i + 1;
        if (end < 0) return null;
        i = end;
      }
      const value = list.slice(from, i).trim();
      if (/\blambda\b/.test(value)) return null; // its own commas and colons are not the list's
      name += `=${value}`;
    }
    if (i < list.length && list[i] !== ',') return null;
    out.push(name);
  }
  return out.join(', ');
}

// TypeScript as it runs: declarations of types gone, and the types of variables, parameters and results with them.
// Not in a file with decorators, whose types can be there at run time (dependency injection, ORMs).
const NOT_CALLED = /^(?:if|for|while|switch|catch|with|return|function|typeof|await|super|new)$/;
const TYPED = new RegExp(
  [
    String.raw`\bfunction\b\s*\*?\s*[\w$]*\s*(?=[<(])`,
    String.raw`\b(?:const|let|var) [\w$]+!?\s*(?=:)`,
    String.raw`^[ \t]+(?:(?:public|private|protected|static|override|async|readonly|get|set) )*\*?\s*#?([\w$]+)(?=[<(])`,
    String.raw`(?:[=(,>]|\breturn)\s*(?:async\s*)?(?=\()`,
  ].join('|'),
  'gm'
);
function withoutTypes(code) {
  if (/(?:^|[\s(,])@[A-Za-z_$]/.test(code)) return code;
  const type = /^(?:export )?(?:declare )?(?:interface [^{]*(?=\{)|type [\w$]+(?=[ <=]))/;
  let s = blocks(code)
    .filter((u) => {
      if (/^import type [\w\s{},*$]+ from \ue000\d+\ue001;?$|^export type \{[\w\s,]*\}(?: from \ue000\d+\ue001)?;?$/.test(u)) return false;
      const m = u.match(type);
      if (!m) return true;
      if (m[0].includes('interface ')) return past(u, m[0].length) !== u.length;
      let at = m[0].length;
      if (u[at] === '<') at = pastAngle(u, at);
      const eq = at < 0 ? null : u.slice(at).match(/^\s*=/);
      const end = eq ? pastType(u, at + eq[0].length) : -1;
      return end < 0 || !/^;?$/.test(u.slice(end));
    })
    .join('\n');
  TYPED.lastIndex = 0;
  for (let m; (m = TYPED.exec(s)); ) {
    const at = m.index + m[0].length;
    if (TYPED.lastIndex === m.index) TYPED.lastIndex++;
    if (s[at] === ':') {
      const end = pastType(s, at + 1);
      if (end > 0 && /^\s*(?:=(?!>)|;|,|\n|$|of\b)/.test(s.slice(end, end + 200))) s = s.slice(0, at).trimEnd() + s.slice(end);
      continue;
    }
    if (m[1] && NOT_CALLED.test(m[1])) continue;
    const from = s[at] === '<' ? pastAngle(s, at) : at;
    const end = from < 0 || s[from] !== '(' ? -1 : past(s, from);
    if (end < 0) continue;
    const typed = s.slice(end).match(/^\s*:/);
    const after = typed ? pastType(s, end + typed[0].length) : end;
    const arrow = !m[1] && !m[0].startsWith('function');
    if (after < 0 || !(arrow ? /^\s*=>/ : /^ *\{/).test(s.slice(after, after + 200))) continue;
    const list = untyped(s.slice(from + 1, end - 1), 'ts');
    if (list !== null) s = `${s.slice(0, at)}(${list}) ${s.slice(after).trimStart()}`;
  }
  return s;
}

// Python without the hints of functions and variables. A class body keeps its own, which dataclasses and models read,
// as does a function whose decorator may; a file using a library that reads hints keeps them all.
const READS_HINTS = /\b(?:typer|fire|fastapi|pydantic|msgspec|attrs?|injector|beartype|typeguard|singledispatch|get_type_hints|inspect|__annotations__)\b/;
const PLAIN = /^\s*@(?:staticmethod|classmethod|property|override|(?:abc\.)?abstractmethod|contextmanager|\w+\.setter)$/;
function withoutHints(code) {
  if (READS_HINTS.test(code)) return code;
  let s = code.replace(/^[ \t]*from (?:typing|typing_extensions|collections\.abc|__future__) import (?:\(([\w\s,]*)\)|([\w ,]+))$\n?/gm, (all, a, b) => ((a || b).split(',').every((n) => /^\s*(?:[A-Z]\w*|annotations)?\s*$/.test(n)) ? '' : all));
  const def = /^([ \t]*)(?:async )?def \w+(?=\()/gm;
  for (let m; (m = def.exec(s)); ) {
    const above = s.slice(0, m.index).split('\n').slice(0, -1);
    while (above.length && PLAIN.test(above[above.length - 1])) above.pop();
    if (/^\s*[@)]/.test(above[above.length - 1] || '')) continue;
    const at = m.index + m[0].length;
    const end = past(s, at);
    const typed = s.slice(end).match(/^\s*->/);
    const after = typed ? pastHint(s, end + typed[0].length) : end;
    const list = end < 0 || after < 0 || s[after] !== ':' ? null : untyped(s.slice(at + 1, end - 1), 'py');
    if (list !== null) s = `${s.slice(0, at)}(${list})${s.slice(after)}`;
  }
  const lines = s.split('\n');
  const deep = (l) => l.match(/^[ \t]*/)[0].length;
  let open = 0;
  lines.forEach((l, i) => {
    const m = !open && l.match(/^([ \t]*)([A-Za-z_]\w*)\s*:([^=(]+)=(?!=)/);
    for (const c of l) open += OPEN.includes(c) ? 1 : CLOSE.includes(c) ? -1 : 0;
    if (!m || /^(?:else|try|finally)$/.test(m[2])) return;
    for (let j = i - 1, limit = deep(l); limit > 0; j--) {
      if (j < 0 || (deep(lines[j]) < limit && /^\s*(?:class\b|[)\]}])/.test(lines[j]))) return;
      if (deep(lines[j]) >= limit) continue;
      if (/^\s*(?:async )?def\b/.test(lines[j])) break;
      limit = deep(lines[j]);
    }
    lines[i] = `${m[1]}${m[2]} = ${l.slice(m[0].length).trim()}`;
  });
  return lines.join('\n');
}

// The top-level statements, as far as brackets and indentation show them.
function blocks(code) {
  const out = [];
  let open = 0;
  for (const line of code.split('\n')) {
    if (!line) continue;
    if (open > 0 || !out.length || /^[\s)\]}]/.test(line)) out.push(`${out.length ? `${out.pop()}\n` : ''}${line}`);
    else out.push(line);
    for (const c of line) open += OPEN.includes(c) ? 1 : CLOSE.includes(c) ? -1 : 0;
  }
  return out;
}

// [{ code, text }] for each top-level statement, text with its literals back in; null for a file this cannot read.
function read(rel, source) {
  const lang = LANG[path.extname(rel).toLowerCase()];
  if (!lang) return null;
  try {
    const { code, lits } = lex(source, lang);
    const bare = lang === 'ts' ? withoutTypes(code) : lang === 'py' ? withoutHints(code) : code;
    return blocks(bare).map((b) => ({ code: b, text: b.replace(MARK, (_, n) => lits[n]) }));
  } catch (e) {
    if (e instanceof Unsure) return null;
    throw e;
  }
}

// What the file does, as one hash; null when it cannot be told.
function print(rel, source) {
  const all = read(rel, source);
  return all && crypto.createHash('sha1').update(JSON.stringify(all.map((b) => b.text))).digest('hex');
}

// The name of the function a statement defines, when defining it is all the statement does.
function defines(code, lang) {
  if (lang === 'py') return (code.match(/^(?:async )?def (\w+)\(/) || [])[1];
  if (lang === 'go' || lang === 'rs') {
    const m = code.match(lang === 'go' ? /^func (\w+)[[(]/ : /^(?:pub(?:\([\w: ]*\))? )?(?:(?:async|const|unsafe) )*fn (\w+)[<(]/);
    return m && code.endsWith('}') ? m[1] : null;
  }
  let m = code.match(/^(?:export )?(?:async )?function ?\*? ?([\w$]+)(?:<[^(]*>)?(?=\()/);
  const inline = !m && (m = code.match(/^(?:(?:export )?const |(?:module\.)?exports\.)([\w$]+) = (?:async )?(?:(function) ?\*? ?[\w$]*(?=\()|[\w$]+(?= =>)|(?=\())/));
  if (!m) return null;
  let at = m[0].length;
  if (code[at] === '(') at = past(code, at);
  if (at < 0) return null;
  const arrow = inline && !m[2];
  const body = code.slice(at).match(arrow ? /^ ?=>\s*/ : /^(?::[^{;\n]*)? ?(?=\{)/);
  if (!body) return null;
  at += body[0].length;
  if (code[at] === '{') return /^;?$/.test(code.slice(past(code, at))) ? m[1] : null;
  // An expression body: one line, and nothing declared after it.
  let rest = code.slice(at).replace(/;$/, '');
  for (let i = 0; i < rest.length; i++) if (OPEN.includes(rest[i])) rest = rest.slice(0, i) + rest.slice(past(rest, i) - 1 || rest.length);
  return /[\n;,]/.test(rest) ? null : m[1];
}

// A list of names a function's removal shortens: { of, names, exports }.
function listed(text, lang) {
  const q = String.raw`(?:'[^'\n]*'|"[^"\n]*")`;
  const forms =
    lang === 'py'
      ? [[/^(__all__) = \[([^\]]*)\]$/, true], [/^from ([\w.]+) import \(([\w\s,]*)\)$/], [/^from ([\w.]+) import ([\w ,]+)$/], [/^(import) (\w+)$/]]
      : [
          [/^(module\.exports =|export) \{([\w$\s,]*)\};?$/, true],
          [new RegExp(String.raw`^(?:const|let|var|import) ()\{([\w$\s,]*)\} (= require\(${q}\)|from ${q});?$`)],
          [new RegExp(String.raw`^(?:const|let|var|import) (\* as )?([\w$]+) (= require\(${q}\)|from ${q});?$`)],
          [/^(?:module\.)?(exports)\.([\w$]+) = \2;?$/, true],
        ];
  for (const [re, exports] of lang === 'js' || lang === 'ts' || lang === 'py' ? forms : []) {
    const m = text.match(re);
    if (m) return { of: `${m[1]} ${m[3] || ''}`, exports: !!exports, names: m[2].split(',').map((n) => n.trim().replace(/^(['"])(\w+)\1$/, '$2')).filter(Boolean) };
  }
  return null;
}

// Functions a framework, runtime or linker finds by name: taking one away changes what happens, though nothing says so.
const FOUND_BY_NAME = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|main|init|setup|teardown|handler|middleware|proxy|loader|action|load|register|activate|deactivate|config|get(?:Server|Static)\w+|generate\w+|on[A-Z]\w*|(?:pytest|test|setup|teardown)_\w+|(?:setUp|tearDown)\w+|Test\w+|__\w+__)$/;

// The names of the functions taken out, when that is the whole difference; otherwise null. The lists that named them,
// and imports only they used, may go with them. Nothing left in the file may mention them.
function removed(rel, was, now) {
  const lang = LANG[path.extname(rel).toLowerCase()];
  const [old, left] = [read(rel, was), read(rel, now)];
  if (!old || !left) return null;
  // An import's names, without the path they come from: './q' is no use of q.
  const words = (list) => new Set(list.flatMap((b) => (listed(b.text, lang) || { names: b.text.match(/[\w$]+/g) || [] }).names));
  const gone = [];
  const unlisted = [];
  let hole = false;
  let j = 0;
  for (const [i, b] of old.entries()) {
    const next = left[j];
    if (next && next.text === b.text) {
      if (hole && /^[([`+\-*/.,]/.test(b.text)) return null; // would now join the statement before the gap
      hole = false;
      j++;
      continue;
    }
    const name = defines(b.code, lang);
    if (name) {
      if (i && /^[@#]/.test(old[i - 1].text)) return null; // its decorator would now be the next one's
      gone.push({ name, text: b.text });
      hole = true;
      continue;
    }
    const list = listed(b.text, lang);
    if (!list) return null;
    const shorter = next && listed(next.text, lang);
    const kept = shorter && shorter.of === list.of && shorter.names.join() === list.names.filter((n) => shorter.names.includes(n)).join() ? shorter.names : null;
    if (kept) j++;
    else hole = true;
    unlisted.push(...list.names.filter((n) => !(kept || []).includes(n)).map((n) => ({ name: n, exports: list.exports })));
  }
  if (j < left.length || !gone.length) return null;
  const still = words(left);
  const names = gone.map((g) => g.name);
  const used = words(gone);
  if (names.some((n) => still.has(n) || FOUND_BY_NAME.test(n))) return null;
  return unlisted.every((u) => (u.exports ? names.includes(u.name) : used.has(u.name) && !still.has(u.name))) ? names : null;
}

// Which of `files` (changed, not tests) may do something else than they did when the gate last passed. Only a file
// edited in place can be let off. One gated before is compared with the print kept then; one that was already
// changed when the session began has nothing to be compared with.
function changed(root, base, files, { mine, state, cfg }) {
  const verified = state.verified || {};
  const dirty = new Set((state.baseline && state.baseline.dirty) || []);
  const edited = new Set(mine.filter((c) => c.code === 'M').map((c) => c.path));
  const fresh = files.filter((p) => !(p in verified) && !dirty.has(p) && edited.has(p));
  const before = git.showAll(root, base, fresh);
  return files.filter((p) => {
    const now = rules.readText(root, p);
    const then = p in verified ? (state.prints || {})[p] : before.has(p) && print(p, before.get(p));
    if (!now || !then) return true;
    if (then === print(p, now)) return false;
    const names = before.has(p) && removed(p, before.get(p), now);
    return !names || mentioned(root, names, p, cfg);
  });
}

// Whether any other file, tests and docs apart, still says one of the names.
function mentioned(root, names, rel, cfg) {
  const r = git.git(root, ['grep', '--no-color', '--untracked', '-I', '-l', '-z', '-w', '-F', ...names.flatMap((n) => ['-e', n]), '--', ':/']);
  return r.out.split('\0').some((p) => p && p !== rel && !p.startsWith('.potato/') && !rules.matchAny(p, cfg.guard.tests) && !rules.matchAny(p, cfg.gate.nonCode));
}

// The prints to keep with a green gate: { path: print } for the source files among `files` that have one.
function prints(root, files) {
  return Object.fromEntries(files.filter((p) => rules.isCode(p)).map((p) => [p, print(p, rules.readText(root, p))]).filter(([, h]) => h));
}

module.exports = { print, removed, changed, prints };
