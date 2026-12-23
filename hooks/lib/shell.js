'use strict';
// Which files a shell command writes, as far as its text shows: redirects, tee, in-place edits, copies,
// moves, deletions, and inline scripts that name a file and write. Best effort by nature (a script file
// run by name is opaque), so the Stop gate re-checks the diff. The PowerShell tool gets the same reading:
// its cmdlets and aliases, here-strings as data, backslash paths.

const fs = require('fs');
const os = require('os');
const path = require('path');

const HEREDOC = /<<-?\s*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n([\s\S]*?)\n[ \t]*\2(?=\s|$)/g;
const INTERPRETER = /^(?:\w+=\S*\s+)*(?:python[\d.]*|node|perl|ruby|bash|sh|zsh)\b/;
const INLINE = /\b(?:python[\d.]*|node|perl|ruby)\b[^|;&\n]*?\s-[A-Za-z]*[ce]\s+(['"])([\s\S]*?)\1/g;
const SHELL = /\b(?:ba|z)?sh\b/;
const WRITES = /write_text|write_bytes|(?<!\b(?:stdout|stderr))\.write\(|\.dump\(|open\b[^)]*,\s*['"](?:[wax+]|\+?>)|writeFile|appendFile|createWriteStream|File\.write/;
const REDIRECTED = />\s*['"]?[\w./-]/;
// potato's own settings, wherever the project root is.
const SETTINGS = /(^|[\\/])\.potato[\\/]config\.json$/;
const IN_PLACE = { sed: /^(?:-[a-zA-Z]*i|--in-place)/, perl: /^-[a-zA-Z]*i/ };

// PowerShell. A here-string is data, a backtick continues a line, and a string has no backslash escapes.
const HERESTRING = /@(['"])[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*\1@/g;
const PS_QUOTED = /'(?:[^']|'')*'|"(?:[^"`]|`[\s\S]|"")*"/g;
const PS_SWITCHES = ['force', 'recurse', 'nonewline', 'append', 'noclobber', 'whatif', 'passthru', 'verbose', 'confirm', 'asbytestream'];
const PS_PATHS = ['path', 'literalpath', 'filepath', 'destination'];
const PS_WRITERS = new Set(['set-content', 'sc', 'add-content', 'ac', 'out-file', 'tee-object', 'clear-content', 'clc', 'new-item', 'ni']);
const PS_REMOVERS = new Set(['remove-item', 'ri', 'del', 'erase', 'rd', 'rmdir']);
const PS_MOVERS = new Set(['copy-item', 'cpi', 'copy', 'move-item', 'mi', 'move', 'rename-item', 'rni', 'ren']);
const PS_CD = new Set(['set-location', 'sl', 'chdir']);
const DOTNET_FILE = /\[(?:System\.)?IO\.File\]::(Write|Append|Delete|Copy|Move)\w*\(([^)]*)\)/gi;

// PowerShell accepts any unambiguous prefix of a parameter name: -fo is -Force, -dest is -Destination.
function psParam(token, names) {
  const n = token.slice(1).toLowerCase();
  return n ? names.find((p) => p.startsWith(n)) : undefined;
}

// { path, destination: values of those parameters; pos: positional arguments }, with arrays (a,b) split.
function psArgs(rest) {
  const out = { path: [], destination: [], pos: [] };
  const each = (t) => t.split(',').filter(Boolean);
  for (let i = 0; i < rest.length; i++) {
    let t = rest[i];
    if (!t.startsWith('-')) {
      out.pos.push(...each(t));
      continue;
    }
    let value;
    const colon = t.indexOf(':'); // -Path:file
    if (colon > 0) {
      value = t.slice(colon + 1);
      t = t.slice(0, colon);
    }
    const param = psParam(t, PS_PATHS);
    if (param) {
      if (value === undefined) value = rest[++i];
      if (value) out[param === 'destination' ? 'destination' : 'path'].push(...each(value));
    } else if (value === undefined && !psParam(t, PS_SWITCHES)) i++; // some other parameter: its value is not a path
  }
  return out;
}

function isFile(abs) {
  try {
    return fs.statSync(abs).isFile();
  } catch {
    return false;
  }
}

function isDir(abs) {
  try {
    return fs.statSync(abs).isDirectory();
  } catch {
    return false;
  }
}

// The command without its output redirects: `2>&1`, `> file` and `&> file` are not arguments.
function unredirected(text) {
  return text.replace(/[\d&]?>{1,2}\|?\s*[^\s<>&;()|]+|\d?>&\d/g, ' ');
}

// The home and state directories, as a command may spell them at the start of a path.
const expand = (token) =>
  token
    .replace(/^(?:~|\$(?:env:)?(?:HOME|USERPROFILE)|\$\{(?:HOME|env:USERPROFILE)\})(?=[\\/]|$)/i, () => os.homedir())
    .replace(/^\$(?:env:)?\{?(CLAUDE_CONFIG_DIR|POTATO_STATE_DIR)\}?(?=[\\/]|$)/i, (m, name) => process.env[name.toUpperCase()] || m);

// The files under `root` a command writes, relative to it.
function writes(cmd, cwd, root, opts) {
  const rels = [...targets(cmd, cwd, opts).keys()].map((abs) => path.relative(root, abs).split(path.sep).join('/'));
  return rels.filter((rel) => rel && !rel.startsWith('..'));
}

// Every path a command writes, wherever it is -> whether the command deletes or moves it. A path may hold wildcards.
// opts.known(abs): a file that an inline script's strings may name before it exists.
function targets(cmd, cwd, opts) {
  const ps = !!(opts && opts.powershell);
  const known = (opts && opts.known) || (() => false);
  const found = new Map();
  const add = (dir, raw, gone) => {
    const token = raw && expand(ps ? raw.replace(/\\/g, '/') : raw);
    if (!token || token.startsWith('/dev/') || /^[&$(]/.test(token)) return;
    const abs = path.resolve(dir, token);
    found.set(abs, !!gone || !!found.get(abs));
  };
  const scripts = [];

  // Heredoc bodies are data unless an interpreter reads them. The rest of the opening line stays:
  // `cat <<EOF > file` has its redirect there.
  let text = String(cmd);
  if (ps) text = text.replace(HERESTRING, '""').replace(/`\r?\n/g, ' ');
  text = text.replace(HEREDOC, (m, q, tag, rest, body, at, whole) => {
    const head = whole.slice(0, at).split(/\n|&&|\|\||[;|]/).pop().trim();
    if (INTERPRETER.test(head)) scripts.push({ body, sh: SHELL.test(head.match(INTERPRETER)[0]) });
    return ` ${rest}\n`;
  });
  for (const m of text.matchAll(INLINE)) scripts.push({ body: m[2] });

  // Quoted strings become single tokens, so a `>` inside one is not a redirect.
  const quoted = [];
  text = text.replace(ps ? PS_QUOTED : /'[^']*'|"(?:[^"\\]|\\.)*"/g, (q) => `\uE000${quoted.push(q.slice(1, -1)) - 1}\uE000`);
  const plain = (t) => t.replace(/\uE000(\d+)\uE000/g, (m, i) => quoted[Number(i)]);
  if (ps)
    for (const m of text.matchAll(DOTNET_FILE)) {
      const args = m[2].split(',').map((a) => plain(a.trim()));
      const two = /^(copy|move)$/i.test(m[1]);
      add(cwd, args[two ? 1 : 0]);
      if (/^move$/i.test(m[1])) add(cwd, args[0], true);
    }

  let dir = cwd;
  for (const seg of text.split(/&&|\|\||[;|\n]/)) {
    for (const m of seg.matchAll(/(?:^|[^<>-])>{1,2}\|?\s*([^\s<>&;()]+)/g)) add(dir, plain(m[1]));
    const tokens = unredirected(seg)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(plain);
    while (tokens.length && (/^\w+=/.test(tokens[0]) || tokens[0] === 'sudo')) tokens.shift();
    const [first, ...rest] = tokens[0] === 'git' && /^(rm|mv)$/.test(tokens[1]) ? tokens.slice(1) : tokens;
    const name = ps && first ? first.toLowerCase() : first;
    const args = rest.filter((t) => !t.startsWith('-'));
    if (ps && (PS_WRITERS.has(name) || PS_REMOVERS.has(name) || PS_MOVERS.has(name))) {
      const { path: from, destination, pos } = psArgs(rest);
      if (PS_MOVERS.has(name)) {
        const dest = destination[0] || (from.length ? pos[0] : pos[pos.length - 1]);
        const sources = from.length ? from : destination.length ? pos : pos.slice(0, -1);
        const into = dest && isDir(path.resolve(dir, expand(dest.replace(/\\/g, '/'))));
        if (into) sources.forEach((src) => add(dir, dest + '/' + src.replace(/\\/g, '/').split('/').pop()));
        else add(dir, dest);
        if (/^(move|mi$|ren|rni$)/.test(name)) sources.forEach((src) => add(dir, src, true));
      } else (from.length ? from : PS_REMOVERS.has(name) ? pos : pos.slice(0, 1)).forEach((t) => add(dir, t, PS_REMOVERS.has(name)));
    } else if ((name === 'cd' || (ps && PS_CD.has(name))) && args[0]) dir = path.resolve(dir, expand(ps ? args[0].replace(/\\/g, '/') : args[0]));
    else if (name === 'tee' || name === 'rm' || name === 'truncate') args.forEach((t) => add(dir, t, name === 'rm'));
    else if (IN_PLACE[name] && rest.some((t) => IN_PLACE[name].test(t))) args.filter((t) => isFile(path.resolve(dir, expand(t))) || /[*?]/.test(t)).forEach((t) => add(dir, t));
    else if (name === 'cp' || name === 'mv' || name === 'install' || name === 'ln') {
      const dest = args[args.length - 1];
      const sources = args.slice(0, -1);
      if (dest && isDir(path.resolve(dir, expand(dest))))
        sources.forEach((s) => add(dir, path.join(dest, path.basename(s))));
      else add(dir, dest);
      if (name === 'mv') sources.forEach((s) => add(dir, s, true));
    }
  }

  for (const { body, sh } of scripts) {
    // In code a bare `>` compares, or ends an arrow. It redirects only in a string, which a shell may be given to run.
    const commands = sh ? [] : [...body.matchAll(/(['"`])([^'"`\n]*>[^'"`\n]*)\1/g)].map((m) => m[2]);
    for (const c of commands) for (const [abs, gone] of targets(c, cwd, opts)) add(cwd, abs, gone);
    if (!WRITES.test(body) && !(sh && REDIRECTED.test(body)) && !commands.some((c) => /\w.*\s>{1,2}\s*$/.test(c))) continue;
    // Only an existing file counts, as most strings are not paths. potato's own settings count before they exist.
    for (const m of body.matchAll(/(['"`])([^'"`\n]{1,200})\1/g)) {
      const abs = path.resolve(cwd, expand(m[2]));
      if (isFile(abs) || SETTINGS.test(m[2]) || known(abs)) add(cwd, m[2]);
    }
  }
  return found;
}

// Commands whose arguments are only ever text to them. Nothing here takes a program to run, so no printf
// (-v, and zsh's %d, evaluate their argument), no rg (--pre), no xargs or find.
const TEXT_ONLY = new Set(['cd', 'pwd', 'true', 'echo', 'cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep']);

function takesOnlyText([name, sub, ...rest]) {
  if (TEXT_ONLY.has(name)) return true;
  if (name === 'git') {
    if (['add', 'commit', 'tag'].includes(sub)) return true;
    // `push --receive-pack=<command>` and `log --output=<file>` do more with an argument than print it.
    return ['status', 'log', 'diff', 'show', 'push'].includes(sub) && rest.every((w) => /^[\w@%+=:,./~^-]*$/.test(w));
  }
  if (name === 'gh') return sub === 'pr' || sub === 'issue';
  return name === 'node' && /(^|\/)cli\/potato\.js$/.test((sub || '').replace(/\\/g, '/')) && ['debt', 'ledger', 'rule'].includes(rest[0]);
}

// True when no quoted text in the command can be run by it: every command in the line is known to treat its
// arguments as text, and nothing is substituted or written to a file. One unknown command, or any syntax this
// does not read, makes it false; the caller must then assume that quotes hold code.
function onlyText(cmd, opts, takes = takesOnlyText) {
  const ps = !!(opts && opts.powershell);
  const raw = String(cmd);
  // PowerShell also closes a string at a curly quote; --% and here-strings change how the rest is read.
  if (raw.includes('\uE000') || (ps && /[\u2018-\u201F]|--%|@['"]/.test(raw))) return false;
  const quoted = [];
  let live = ''; // what the shell still expands: everything outside single quotes
  const keep = (q) => `\uE000${quoted.push(q) - 1}\uE000`;
  const text = raw.replace(ps ? /'[^']*'|"[^"]*"/g : /\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, (m) => {
    if (m[0] === '\\') return m === '\\\n' ? ' ' : m;
    if (m[0] === '"') live += (ps ? m : m.replace(/\\[\s\S]/g, '')) + '\n';
    return keep(m.slice(1, -1));
  });
  const code = text.replace(/[\d&]?>{1,2}\s*(?:\/dev\/null|\$null)(?=[\s;|&]|$)|\d?>&\d/g, ' ');
  if (/[`'"(){}<>#]/.test(code.replace(/\$\{\w+\}/g, '')) || (!ps && code.includes('\\'))) return false;
  if (/`|\$(?!\w+(?![\w[])|\{\w+\})/.test(live + code)) return false;
  const plain = (t) => t.replace(/\uE000(\d+)\uE000/g, (m, i) => quoted[Number(i)]);
  return code
    .split(/[;|&\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .every((s) => takes(s.split(/\s+/).map(plain)));
}

// Commands that write no file whatever their arguments. sort, uniq, tree and file are not here: each can write one.
const READERS = new Set([...TEXT_ONLY, 'ls', 'stat', 'du', 'df', 'which', 'cut', 'tr', 'diff', 'jq', 'basename', 'dirname', 'realpath', 'sleep']);
const PS_READERS = new Set(['get-content', 'gc', 'type', 'get-childitem', 'gci', 'dir', 'select-string', 'sls', 'get-item', 'test-path', 'measure-object', 'select-object', 'start-sleep']);

// True only when every command in the line is known to write no file. Anything else may have.
function readOnly(cmd, opts) {
  const ps = !!(opts && opts.powershell);
  return onlyText(cmd, opts, ([name, ...rest]) => {
    if (READERS.has(name) || (ps && PS_READERS.has(name.toLowerCase()))) return true;
    if (name === 'rg') return !rest.some((w) => /^--(pre|hostname)/.test(w));
    if (name === 'find') return !rest.some((w) => /^-(exec|ok|delete|fprint|fls)/.test(w));
    return name === 'git' && ['status', 'log', 'diff', 'show', 'blame', 'ls-files', 'rev-parse'].includes(rest[0]) && !rest.some((w) => /^--(ou|ext)/.test(w));
  });
}

const SHELL_C = /(?:(?:^|[\s;&|(/])(?:ba|z|da|k)?sh\s+(?:-\S+\s+)*-\w*c|(?:^|[\s;&|(])eval)\s+(?:"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'|["']?)/g;
const PS_SHELL_C = /(?:^|[\s;&|({/])(?:(?:powershell|pwsh)(?:\.exe)?\s[^;|&\n"']*?-c(?:ommand)?|cmd(?:\.exe)?\s+\/c|iex|invoke-expression)\s+(?:"([^"]*)"|'([^']*)'|["']?)/gi;

// The command with each script it runs inline (`sh -c "…"`, eval, $(…), backticks) starting on a line of its own.
// For finding commands, not for running: it is not the same program.
function opened(cmd, opts) {
  const ps = !!(opts && opts.powershell);
  const subs = (s) => s.replace(ps ? /\$\(/g : /\\[\s\S]|\$\(|`/g, (m) => (m[0] === '\\' ? m : '\n'));
  const joined = String(cmd).replace(ps ? /`\r?\n/g : /\\\r?\n/g, ' '); // continued lines
  const text = joined.replace(ps ? /'[^']*'|[^']+/g : /'[^']*'|"(?:[^"\\]|\\[\s\S])*"|\\[\s\S]|\$\(|`/g, (m) => (m[0] === "'" ? m : subs(m)));
  const plain = (s) => (ps ? s : s.replace(/\\(["'])/g, '$1'));
  // The whole script comes out of its quotes, so that what follows it is still read as quoted or not.
  const open = (s) => s.replace(ps ? PS_SHELL_C : SHELL_C, (m, dq, sq) => `\n${open(plain(dq || sq || ''))}${dq || sq ? '\n' : ''}`);
  return plain(open(text));
}

module.exports = { SETTINGS, unredirected, writes, targets, onlyText, readOnly, opened };
