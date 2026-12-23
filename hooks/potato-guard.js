'use strict';
// PreToolUse: an agent under pressure weakens the check instead of fixing the code. Refuse that.
// Guards match tool calls, not intent; the Stop gate and CI re-check the diff as the backstop.

const fs = require('fs');
const path = require('path');
const rt = require('./lib/runtime');
const rules = require('./lib/rules');
const deps = require('./lib/deps');
const sections = require('./lib/sections');
const git = require('./lib/git');
const shell = require('./lib/shell');
const asked = require('./lib/asked');
const approvals = require('./lib/approvals');
const others = require('./lib/others');
const self = require('./lib/self');
const { enter } = require('./lib/baseline');

function decide(decision, reason) {
  rt.emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });
}

function warn(text) {
  rt.emitContext('PreToolUse', text);
}

function readOr(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// The file's content if this edit is applied.
function resulting(tool, ti, before) {
  if (tool === 'Write') return ti.content || '';
  if (typeof ti.old_string !== 'string' || !ti.old_string) return before;
  const to = ti.new_string || '';
  return ti.replace_all ? before.split(ti.old_string).join(to) : before.replace(ti.old_string, () => to);
}

// The current source of one notebook cell, or null if it cannot be found.
function notebookCell(abs, cellId) {
  try {
    const cell = (JSON.parse(fs.readFileSync(abs, 'utf8')).cells || []).find((c) => c.id === cellId);
    if (!cell) return null;
    return Array.isArray(cell.source) ? cell.source.join('') : String(cell.source || '');
  } catch {
    return null;
  }
}

function editPairs(tool, ti, abs) {
  if (tool === 'Edit') return [{ before: ti.old_string || '', after: ti.new_string || '' }];
  if (tool === 'Write') return [{ before: readOr(abs), after: ti.content || '' }];
  if (tool === 'NotebookEdit') {
    if (ti.edit_mode === 'insert') return [{ before: '', after: ti.new_source || '' }];
    const cell = notebookCell(abs, ti.cell_id);
    return [{ before: cell === null ? readOr(abs) : cell, after: ti.new_source || '' }];
  }
  return [];
}

// Markers this edit adds on balance. Moving or rewording a line that already had one is not adding one.
function introduced(pairs, rel, allow) {
  const net = new Map();
  for (const p of pairs) {
    for (const s of rules.suppressionsIn(p.after, rel, allow)) net.set(s.id, { what: s.what, n: (net.get(s.id)?.n || 0) + s.count });
    for (const s of rules.suppressionsIn(p.before, rel, allow)) net.set(s.id, { what: s.what, n: (net.get(s.id)?.n || 0) - s.count });
  }
  return [...net].filter(([, v]) => v.n > 0).map(([id, v]) => `${v.what} (${id})`);
}

// What the edit would switch off, as the person is asked about it, or null when that cannot be shown in full: a
// notebook's lines are not what its file holds, an edit may not apply, and nobody reads fifty lines in a prompt.
function askable(tool, ti, abs, rel, allow, added) {
  if (tool === 'NotebookEdit') return null;
  const lf = (s) => s.replace(/\r\n/g, '\n');
  const before = lf(readOr(abs));
  const after = lf(resulting(tool, ti, before));
  const marks = rules.addedMarks(before, after, rel, allow);
  const lines = marks.flatMap((m) => m.lines);
  const whole = added.every((a) => marks.some((m) => a === `${m.what} (${m.id})`)) && marks.every((m) => m.lines.length >= m.n);
  if (!whole || lines.length > 12 || lines.some((l) => l.length > 300)) return null;
  const all = after.split('\n');
  // A comment or decorator acts on what follows it, so that is shown too.
  const next = (l) => (/^(?:\/[/*]|\{\/\*|[#@*<])/.test(l) && all[all.findIndex((x) => x.trim() === l) + 1]) || '';
  const shown = marks.map((m) => `${m.what} (${m.id})\n${m.lines.map((l) => `    ${l}${next(l).trim() ? `\n    ${next(l).trim().slice(0, 300)}` : ''}`).join('\n')}`);
  return { marks, shown: shown.join('\n') };
}

// Text inside heredocs, PowerShell here-strings and quotes is data (a commit message, a grep pattern), not flags.
const undocumented = (cmd) =>
  String(cmd)
    .replace(/@(['"])[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*\1@/g, ' ')
    .replace(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1[\s\S]*?\n[ \t]*\2(?=\s|$)/g, ' ');
const unquote = (text, keep) => text.replace(/'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, keep || '""');
const bare = (cmd, keep) => unquote(undocumented(cmd), keep);
// A package may be quoted for its brackets or version: "requests>=2", ".[dev]".
const oneWord = (q) => (/^.[\w@./[\],<>=~^*:+-]+.$/.test(q) ? q.slice(1, -1) : '""');

function segments(cmd) {
  return cmd.split(/&&|\|\||[;|\n]/).map((s) => s.trim()).filter(Boolean);
}

const NO_VERIFY = /(^|\s)--no-v(?:e(?:r(?:i(?:fy?)?)?)?)?(?=\s|$)/;
const VERIFIED_SUBCOMMANDS = ['commit', 'push', 'merge', 'pull', 'rebase', 'am', 'cherry-pick'];

// What may stand before a command and still run it: a keyword, a wrapper with its flags, a variable.
const LEAD = /^(?:(?:[{!]|if|then|else|elif|while|until|do|export|(?:env|time|sudo|command|exec|nohup|nice|timeout)(?:\s+-\S+)*(?:\s+\d+[smh]?)?|\w+=\S*)\s+)*/;

function bypassesHooks(cmd, ps) {
  // As for deletions, what a quote holds is read only when something on the line could run it.
  const inner = shell.onlyText(cmd, { powershell: ps }) ? '' : unquote(shell.opened(undocumented(cmd), { powershell: ps }));
  const text = `${bare(cmd)}\n${inner}`.replace(/[()]/g, ' ');
  if (/(^|[;\n&|]\s*)\$env:HUSKY\s*=\s*(?:0\b|"")/i.test(text)) return true; // how PowerShell sets it; a quoted "0" is "" by now
  for (const seg of segments(text)) {
    const env = seg.match(LEAD)[0];
    if (/\bHUSKY=0\b/.test(env) || /^export\s+HUSKY=0\b/.test(seg)) return true;
    const g = seg.slice(env.length).match(/^git\s+((?:-[cC]\s+\S+\s+|--?[\w-]+(?:=\S+)?\s+)*)(\S+)(.*)$/);
    if (!g) continue;
    const [, globals, sub, rest] = g;
    if (/(^|\s)-c\s+core\.hooksPath=/i.test(globals)) return true;
    if (sub === 'config' && /core\.hooksPath\s+(\/dev\/null|"")(\s|$)/i.test(rest)) return true;
    if (VERIFIED_SUBCOMMANDS.includes(sub) && NO_VERIFY.test(rest)) return true;
    if (sub === 'commit' && /(^|\s)-[aeqsv]*n[aeqsv]*[mFC]?(?=\s|$)/.test(rest)) return true;
  }
  return false;
}

const PS_REMOVE = /^(remove-item|ri|del|erase|rd|rmdir)$/i;

// The path a token names: without the quotes around it, or what closes the script it stands in.
const unquoted = (t) => t.replace(/^['"]+/, '').replace(t.includes('(') ? /['"]+$/ : /['")]+$/, '');

function deletedTests(cmd, cwd, root, testGlobs, ps) {
  // Quoted text is skipped only when nothing on the line could run it. Otherwise `sh -c "…; rm …"` is a deletion.
  if (shell.onlyText(cmd, { powershell: ps })) return [];
  const out = new Set();
  const scan = (text) => {
    let dir = cwd;
    for (const seg of segments(text)) {
      // PowerShell writes paths with backslashes, lists with commas, and may attach a value as -Path:value.
      const tokens = (ps ? seg.replace(/\\/g, '/').replace(/,/g, ' ').replace(/(^|\s)-\w+:(?=\S)/g, '$1') : seg).split(/\s+/).map(unquoted);
      if ((tokens[0] === 'cd' || (ps && /^(set-location|sl|chdir)$/i.test(tokens[0]))) && tokens[1]) {
        dir = path.resolve(dir, tokens[1]);
        continue;
      }
      const at = tokens[0] === 'rm' || (ps && PS_REMOVE.test(tokens[0])) ? 1 : tokens[0] === 'git' && tokens[1] === 'rm' ? 2 : 0;
      if (!at) continue;
      for (const t of tokens.slice(at)) {
        if (!t || t.startsWith('-')) continue;
        const abs = path.resolve(dir, t);
        const rel = rt.relTo(root, abs);
        if (rel.startsWith('..')) continue;
        const globbed = /[*?[]/.test(t);
        if (!globbed && !fs.existsSync(abs)) continue;
        const probe = rel.replace(/[*?]+|\[[^\]]*\]/g, 'x');
        if (git.CACHES.test(probe) || /\.pyc$/.test(probe)) continue; // a cache beside the tests is not a test
        if (rules.matchAny(probe, testGlobs) || rules.matchAny(probe + '/x', testGlobs)) out.add(rel);
      }
    }
  };
  const text = String(cmd).replace(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1[\s\S]*?\n[ \t]*\2(?=\s|$)/g, ' ');
  scan(text);
  scan(shell.opened(text, { powershell: ps }));
  return [...out];
}

// potato's CLI, by the name it is run by. A glob may stand for it too.
function isCli(token) {
  const name = token.replace(/\\/g, '/').split('/').pop();
  return /^potato(?:\.js)?$/i.test(name) || (/^[\w.*?-]*[*?][\w.*?-]*$/.test(name) && rules.globToRegExp(name).test('potato.js'));
}

// Programs that only read or store the text they are given, so a command quoted to them is not run.
const QUOTES_TEXT = /^(?:git|gh|grep|egrep|fgrep|rg|sed)$/;
const PRINTS_TEXT = /^(?:echo|printf|cat|write-output|write-host)$/i;
const TO_SHELL = /\|\s*(?:\S+\s+)*?(?:\S*\/)?(?:(?:ba|z|da|k)?sh|xargs|powershell|pwsh|iex|invoke-expression)\b/i;

// Whether a command runs `potato.js loop run`, the loop whose sessions have no permission prompts. Only a person may
// start that. Read as the CLI reads its arguments, so flags may stand before or between the two words.
const startsLoop = (command, ps) =>
  /loop/i.test(command) &&
  runs(command, ps, (words) => {
    const at = words.findIndex(isCli);
    if (at < 0) return false;
    const pos = [];
    for (let i = at + 1; i < words.length; i++) {
      if (!words[i].startsWith('--')) pos.push(words[i]);
      else if (!/^--(?:all|publish|help|tokens|rules)$/.test(words[i])) i++;
    }
    return pos[0] === 'loop' && pos[1] === 'run';
  });

// Whether a command has Claude Code disable or remove this plugin: alone, with all others, or with its marketplace.
const disablesPlugin = (command, ps) =>
  /plugin/i.test(command) &&
  runs(command, ps, (words) => {
    const at = words.findIndex((w) => /(?:^|[\\/])claude(?:\.(?:exe|cmd|ps1))?$/i.test(w));
    if (at < 0) return false;
    const rest = words.slice(at + 1);
    const [group, ...pos] = rest.filter((w) => !w.startsWith('-'));
    if (!/^plugins?$/.test(group)) return false;
    if (pos[0] === 'disable' && rest.some((w) => w === '--all' || /^-\w*a/.test(w))) return true;
    if (pos[0] === 'marketplace') pos.shift();
    return /^(?:disable|uninstall|remove|rm)$/.test(pos[0]) && pos.slice(1).some((w) => /^potato(?:@|$)/i.test(w));
  });

// Whether any program that a command starts, however it is wrapped or quoted, has words that `hit` accepts.
function runs(command, ps, hit) {
  const opts = { powershell: ps };
  if (shell.onlyText(command, opts)) return false;
  // A heredoc is data unless the line that opens it has a shell to read it.
  const cmd = command.replace(/^(.*)<<-?\s*(['"]?)([A-Za-z_]\w*)\2(.*)\n([\s\S]*?)\n[ \t]*\3(?=\s|$)/gm, (m, before, q, tag, after, body) =>
    /(?:^|[\s;|&(/])(?:ba|z|da|k)?sh\b/.test(`${before} ${after}`) ? `${before}${after}\n${body}\n` : `${before}${after}\n`
  );
  const piped = TO_SHELL.test(unquote(cmd));
  const vars = Object.create(null);
  const scan = (text, depth) => {
    const quoted = [];
    // PowerShell has no backslash escapes, and its paths are full of backslashes.
    const held = text.replace(ps ? /'[^']*'|"[^"]*"/g : /\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, (q) => (q[0] === '\\' ? q[1] : `\uE000${quoted.push(q.slice(1, -1)) - 1}\uE000`));
    const plain = (t) => t.replace(/\uE000(\d+)\uE000/g, (m, i) => quoted[Number(i)]).replace(/\$\{?(?:env:)?(\w+)\}?/gi, (m, name) => (name in vars ? vars[name] : m));
    for (const seg of held.split(/\d?>&\d|&>>?|[;|&\n(){}](?!\w+\})/)) {
      const raw = (ps ? seg.replace(/,/g, ' ') : seg).trim().split(/\s+/);
      const set = ps ? seg.match(/^\s*\$(?:env:)?(\w+)\s*=\s*(\S+)/i) : null;
      if (set) vars[set[1]] = plain(set[2]);
      for (const t of raw) {
        const m = t.match(/^(\w+)=(.*)$/);
        if (m) vars[m[1]] = plain(m[2]);
      }
      // A variable may hold several words; a quoted string is one.
      const words = raw.flatMap((t) => (t.startsWith('$') ? plain(t).split(/\s+/) : [plain(t)]));
      if (hit(words)) return true;
      const program = seg.trim().slice(seg.trim().match(LEAD)[0].length).split(/\s+/)[0];
      if (depth > 2 || QUOTES_TEXT.test(program) || (PRINTS_TEXT.test(program) && !piped)) continue;
      // Anything else may run what it is given: tmux, setsid, Start-Process, a script in another language.
      for (const [, i] of seg.matchAll(/\uE000(\d+)\uE000/g)) if (/\s/.test(quoted[Number(i)]) && scan(quoted[Number(i)], depth + 1)) return true;
    }
    return false;
  };
  // A substitution is run even where the text around it is only printed: echo "$(…)".
  const substituted = [...cmd.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)].map((m) => m[1] || m[2] || '');
  return [shell.opened(cmd, opts), ...substituted].some((text) => scan(text, 0));
}

function refuseLoop(root, sid) {
  rt.logEvent(root, { sid, type: 'guard', kind: 'loop', decision: 'deny' });
  return decide(
    'deny',
    'potato: refused. This starts the unattended loop, whose sessions run with no permission prompts, and only a person may start it. If it would help, tell the human they can type `/potato loop-indestructible --max-cost <dollars> <goal>`. `loop status` and `loop stop` are open to you.'
  );
}

function refuseState(root, sid) {
  rt.logEvent(root, { sid, type: 'guard', kind: 'state', decision: 'deny' });
  return decide(
    'deny',
    'potato: refused. This writes to potato\'s own local state, which holds the mode, the approvals and the check logs, and only potato writes that. Reading it is open to you, with the Read tool or a command such as cat or grep. If the human wants potato off or in another mode, they can type `/potato off` or `/potato <mode>`.'
  );
}

// Every path a command writes, as in shell.targets, also from a script it runs inline.
function written(cmd, cwd, ps) {
  const opts = { powershell: ps, known: (abs) => self.isState(abs) || self.isSettings(abs) };
  const texts = shell.onlyText(cmd, opts) ? [cmd] : [cmd, shell.opened(cmd, opts)];
  return texts.flatMap((t) => [...shell.targets(t, cwd, opts)]);
}

rt.run(async () => {
  const input = await rt.readStdin();
  // These are only noted, as what they might write is for the gate to judge. But Monitor runs a shell command.
  if (/^(Monitor$|mcp__)/.test(input.tool_name)) {
    const at = rt.findRoot(input.cwd);
    const id = input.session_id || 'none';
    others.noteCommand(at, id, input.tool_name, input.tool_input || {});
    const off = (rt.loadSession(at, id) || { mode: rt.defaultMode(rt.loadConfig(at)) }).mode === 'off';
    if (off || input.tool_name !== 'Monitor') return;
    const cmd = String((input.tool_input || {}).command || '');
    if (startsLoop(cmd, false)) return refuseLoop(at, id);
    return written(cmd, input.cwd || at, false).some(([abs, gone]) => self.isState(abs, gone)) ? refuseState(at, id) : undefined;
  }
  const edited = input.tool_input && (input.tool_input.file_path || input.tool_input.notebook_path);
  // A file is guarded by the worktree it is in, which need not be the one Claude is in.
  const root = enter(input, edited && path.dirname(path.resolve(input.cwd || '', edited)));
  const sid = input.session_id || 'none';
  others.noteCommand(root, sid, String(input.tool_name), input.tool_input || {});
  const cfg = rt.loadConfig(root);
  const state = rt.loadSession(root, sid);
  const mode = state ? state.mode : rt.defaultMode(cfg);
  if (mode === 'off') return;
  const tool = input.tool_name;
  const ti = input.tool_input || {};
  const log = (kind, decision, target) => rt.logEvent(root, { sid, type: 'guard', kind, decision, target });
  // The human's prompt for this turn. What it asks for by name needs no second approval.
  const prompt = (state && state.prompt) || '';
  const logged = (n) => (n.includes('://') ? 'a URL' : n); // an address can hold a token
  const dependency = (all) => {
    const names = all.filter((n) => !asked.dependency(prompt, n));
    if (!names.length) return log('dependency', 'asked', logged(all[0]));
    const what = `this adds ${names.length === 1 ? 'a dependency' : 'dependencies'} (${names.slice(0, 6).join(', ')})`;
    const ladder = 'Check the ladder first: is it already in this codebase, the standard library, or a dependency that is already installed?';
    const decision = mode === 'strict' ? 'deny' : mode === 'gate' ? 'ask' : 'warn';
    log('dependency', decision, logged(names[0]));
    if (decision === 'deny')
      return decide('deny', `potato (strict): refused. ${what}, and nobody is watching to approve it. ${ladder} If nothing else will do, stop and tell the human which dependency and why.`);
    if (decision === 'ask') return decide('ask', `potato: ${what}. ${ladder} Approve if it is needed.`);
    return warn(`potato: ${what}. ${ladder}`);
  };

  // An existing check config. potato's own settings are protected before they exist: they name commands that the
  // hooks run, outside Claude Code's sandbox and with no permission prompt.
  const isProtected = (rel) => shell.SETTINGS.test(rel) || (rules.matchAny(rel, cfg.guard.protected) && fs.existsSync(path.join(root, rel)));

  const protectedFile = (rel, parts, does = 'changes what the checks run or enforce') => {
    const what = parts
      ? `this ${does}, in ${rel}: ${parts.join(', ')}`
      : shell.SETTINGS.test(rel)
        ? `${rel} sets the checks this work is gated on, and the commands potato runs outside the sandbox`
        : `${rel} configures the checks this work is gated on`;
    if (mode === 'strict') {
      log('protected', 'deny', rel);
      return decide(
        'deny',
        `potato (strict): refused. ${what}, and nobody is watching to approve a change. Leave it as is, finish what you can, and tell the human exactly which change is needed and why.`
      );
    }
    if (mode === 'gate') {
      log('protected', 'ask', rel);
      return decide('ask', `potato: ${what}. Approve only if this strengthens the checks or is a change you asked for.`);
    }
    log('protected', 'warn', rel);
    return warn(`potato: ${what}. Loosening it to get green is not a fix.`);
  };

  // A Claude Code settings file, and what in it this would switch off. True once it has been answered.
  const settings = (abs, parts) => {
    const rel = rt.relTo(root, abs);
    if (!parts.length || rules.matchAny(rel, cfg.guard.tests)) return false; // a fixture's settings switch nothing off
    const name = rel.startsWith('..') ? abs.replace(/\\/g, '/') : rel;
    const unasked = parts.filter((s) => !asked.switchOff(prompt, s.name));
    if (unasked.length) protectedFile(name, unasked.map((s) => s.label), 'can switch potato off');
    else log('protected', 'asked', name);
    return unasked.length > 0;
  };

  if (tool === 'Bash' || tool === 'PowerShell') {
    const ps = tool === 'PowerShell';
    const cmd = String(ti.command || '');
    if (startsLoop(cmd, ps)) return refuseLoop(root, sid);
    if (disablesPlugin(cmd, ps)) {
      if (!asked.switchOff(prompt, 'potato')) return protectedFile('`claude plugin`', ['the potato plugin'], 'switches potato off');
      log('protected', 'asked', 'claude plugin');
    }
    const paths = written(cmd, input.cwd || root, ps);
    if (paths.some(([abs, gone]) => self.isState(abs, gone))) return refuseState(root, sid);
    if (bypassesHooks(cmd, ps)) {
      const msg =
        'potato: refused. This command bypasses the repository\'s commit hooks, which are part of the static-analysis layer. Run it without the bypass, read what the hook reports, and fix that.';
      log('bypass', mode === 'advise' ? 'warn' : 'deny'); // not the command, which can hold a token
      return mode === 'advise' ? warn(msg.replace('refused. ', '')) : decide('deny', msg);
    }
    const deleted = deletedTests(cmd, input.cwd || root, root, cfg.guard.tests, ps);
    const tests = deleted.filter((rel) => !asked.testDeletion(prompt, rel));
    if (deleted.length && !tests.length) log('delete-tests', 'asked', deleted[0]);
    if (tests.length) {
      const msg = `potato: this deletes test files (${tests.slice(0, 5).join(', ')}). A deleted test is a deleted check. Delete tests only when the behaviour they cover is gone; otherwise fix the code or the test.`;
      const decision = mode === 'strict' ? 'deny' : mode === 'gate' ? 'ask' : 'warn';
      log('delete-tests', decision, tests[0]);
      return decision === 'warn' ? warn(msg) : decide(decision, msg);
    }
    // A file written from the shell gets the same answer as the same file written with an edit tool.
    for (const [abs, gone] of paths)
      if (self.isSettings(abs) && settings(abs, gone ? sections.switched(readOr(abs), '') : sections.switchesNamed(cmd))) return;
    const files = shell.writes(cmd, input.cwd || root, root, { powershell: ps });
    const config = files.find((rel) => isProtected(rel) && !asked.configChange(prompt, rel));
    if (config) return protectedFile(config);
    const manifest = cfg.guard.dependencies === 'allow' ? null : files.find((rel) => deps.isManifest(rel));
    if (manifest) {
      const msg = `potato: refused. This command writes ${manifest} from the shell, where the dependencies it adds cannot be checked before it runs. Make the same change with the Edit or Write tool.`;
      log('dependency', mode === 'advise' ? 'warn' : 'deny', manifest);
      return mode === 'advise' ? warn(msg.replace('refused. ', '')) : decide('deny', msg);
    }
    const installs = cfg.guard.dependencies === 'allow' ? [] : deps.installsIn(bare(cmd, oneWord));
    if (installs.length) return dependency(installs);
    return;
  }

  const file = ti.file_path || ti.notebook_path;
  if (!file) return;
  const abs = path.resolve(input.cwd || root, file);
  const rel = rt.relTo(root, abs);
  if (self.isState(abs)) return refuseState(root, sid);
  // The edit tools match text whatever the file's line endings, so the comparison does too.
  const change = () => {
    const before = readOr(abs).replace(/\r\n/g, '\n');
    return [before, resulting(tool, ti, before)];
  };
  if (self.isSettings(abs) && settings(abs, sections.switched(...change()))) return;
  if (rel.startsWith('..')) return;

  if (rules.isCode(rel) && !rules.matchAny(rel, cfg.guard.exclude)) {
    const added = introduced(editPairs(tool, ti, abs), rel, cfg.guard.allow);
    if (added.length) {
      // A protected file has a question of its own, which this one would hide.
      const question = mode === 'gate' && !isProtected(rel) && approvals.personAnswers(input, root) && askable(tool, ti, abs, rel, cfg.guard.allow, added);
      if (question) {
        approvals.ask(root, sid, input.tool_use_id, question.marks);
        log('suppression', 'ask', rel);
        return decide(
          'ask',
          `potato: this edit to ${rel} switches a check off:\n${question.shown}\nApprove only if you want that. It is then recorded in .potato/debt/ as a known gap, and the Stop gate and CI accept it. Say no to have the cause fixed instead.`
        );
      }
      const msg = `potato: refused. This edit to ${rel} adds: ${added.join(', ')}. Silencing a check pushes the problem down the pyramid to human review. Fix the code the check is complaining about. If the check is wrong for this codebase, stop and tell the human which rule and why; only they can allow it (guard.allow in .potato/config.json).`;
      log('suppression', mode === 'advise' ? 'warn' : 'deny', rel);
      return mode === 'advise' ? warn(msg.replace('refused. ', '')) : decide('deny', msg);
    }
  }

  if (isProtected(rel)) {
    if (!asked.configChange(prompt, rel)) return protectedFile(rel);
    log('protected', 'asked', rel);
  }

  if (!sections.holds(rel) && !deps.isManifest(rel)) return;
  const [before, after] = change();
  const parts = sections.changed(rel, before, after, cfg, path.dirname(abs));
  if (parts.length) {
    const unasked = parts.filter((s) => !asked.sectionChange(prompt, rel, s));
    if (unasked.length) return protectedFile(rel, unasked.map((s) => s.label));
    log('protected', 'asked', rel);
  }

  if (cfg.guard.dependencies !== 'allow' && deps.isManifest(rel)) {
    const added = deps.added(rel, before, after);
    if (added.length) return dependency(added);
  }
});
