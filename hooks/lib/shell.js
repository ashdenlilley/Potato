'use strict';
// Which files a shell command writes, as far as its text shows: redirects, tee, in-place edits, copies,
// moves, deletions, and inline scripts that name a file and write. Best effort by nature (a script file
// run by name is opaque), so the Stop gate re-checks the diff.

const fs = require('fs');
const path = require('path');

const HEREDOC = /<<-?\s*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n([\s\S]*?)\n[ \t]*\2(?=\s|$)/g;
const INTERPRETER = /^(?:\w+=\S*\s+)*(?:python[\d.]*|node|perl|ruby|bash|sh|zsh)\b/;
const INLINE = /\b(?:python[\d.]*|node|perl|ruby)\b[^|;&\n]*?\s-[A-Za-z]*[ce]\s+(['"])([\s\S]*?)\1/g;
const WRITES = /write_text|write_bytes|\.write\(|\.dump\(|open\([^)]*,\s*['"][wax+]|writeFile|appendFile|createWriteStream|File\.write|>\s*['"]?[\w./-]/;
const IN_PLACE = { sed: /^(?:-[a-zA-Z]*i|--in-place)/, perl: /^-[a-zA-Z]*i/ };

function isFile(abs) {
  try {
    return fs.statSync(abs).isFile();
  } catch {
    return false;
  }
}

function writes(cmd, cwd, root) {
  const found = new Set();
  const add = (dir, token) => {
    if (!token || token.startsWith('/dev/') || /^[&$(]/.test(token)) return;
    const rel = path.relative(root, path.resolve(dir, token)).split(path.sep).join('/');
    if (rel && !rel.startsWith('..')) found.add(rel);
  };
  const scripts = [];

  // Heredoc bodies are data unless an interpreter reads them. The rest of the opening line stays:
  // `cat <<EOF > file` has its redirect there.
  let text = String(cmd).replace(HEREDOC, (m, q, tag, rest, body, at, whole) => {
    const head = whole.slice(0, at).split(/\n|&&|\|\||[;|]/).pop().trim();
    if (INTERPRETER.test(head)) scripts.push(body);
    return ` ${rest}\n`;
  });
  for (const m of text.matchAll(INLINE)) scripts.push(m[2]);

  // Quoted strings become single tokens, so a `>` inside one is not a redirect.
  const quoted = [];
  text = text.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (q) => `\uE000${quoted.push(q.slice(1, -1)) - 1}\uE000`);
  const plain = (t) => t.replace(/\uE000(\d+)\uE000/g, (m, i) => quoted[Number(i)]);

  let dir = cwd;
  for (const seg of text.split(/&&|\|\||[;|\n]/)) {
    for (const m of seg.matchAll(/(?:^|[^<>-])>{1,2}\|?\s*([^\s<>&;()]+)/g)) add(dir, plain(m[1]));
    const tokens = seg
      .replace(/\d?>{1,2}\|?\s*[^\s<>&;()]+|\d?>&\d/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(plain);
    while (tokens.length && (/^\w+=/.test(tokens[0]) || tokens[0] === 'sudo')) tokens.shift();
    const [name, ...rest] = tokens[0] === 'git' && /^(rm|mv)$/.test(tokens[1]) ? tokens.slice(1) : tokens;
    const args = rest.filter((t) => !t.startsWith('-'));
    if (name === 'cd' && args[0]) dir = path.resolve(dir, args[0]);
    else if (name === 'tee' || name === 'rm' || name === 'truncate') args.forEach((t) => add(dir, t));
    else if (IN_PLACE[name] && rest.some((t) => IN_PLACE[name].test(t))) args.filter((t) => isFile(path.resolve(dir, t))).forEach((t) => add(dir, t));
    else if (name === 'cp' || name === 'mv' || name === 'install' || name === 'ln') {
      const dest = args[args.length - 1];
      const sources = args.slice(0, -1);
      if (dest && fs.existsSync(path.resolve(dir, dest)) && fs.statSync(path.resolve(dir, dest)).isDirectory())
        sources.forEach((s) => add(dir, path.join(dest, path.basename(s))));
      else add(dir, dest);
      if (name === 'mv') sources.forEach((s) => add(dir, s));
    }
  }

  for (const body of scripts) {
    if (!WRITES.test(body)) continue;
    for (const m of body.matchAll(/(['"`])([^'"`\n]{1,200})\1/g)) if (isFile(path.resolve(cwd, m[2]))) add(cwd, m[2]);
  }
  return [...found];
}

module.exports = { writes };
