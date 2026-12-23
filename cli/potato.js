#!/usr/bin/env node
'use strict';
// potato CLI. Run by path (hooks/lib/command.js); nothing puts it on PATH.
// Everything here only ever strengthens: rules can be added, not removed; lessons recorded, not erased.

const fs = require('fs');
const path = require('path');
const lib = path.join(__dirname, '..', 'hooks', 'lib');
const rt = require(path.join(lib, 'runtime'));
const rules = require(path.join(lib, 'rules'));
const git = require(path.join(lib, 'git'));
const detect = require(path.join(lib, 'detect'));
const checks = require(path.join(lib, 'checks'));
const ledger = require(path.join(lib, 'ledger'));
const instructions = require(path.join(lib, 'instructions'));
const summary = require(path.join(lib, 'summary'));
const prose = require(path.join(lib, 'prose'));
const deps = require(path.join(lib, 'deps'));
const lintgaps = require(path.join(lib, 'lintgaps'));
const reuse = require(path.join(lib, 'reuse'));
const loop = require(path.join(lib, 'loop'));
const { potato } = require(path.join(lib, 'command'));

const HELP = `potato: push every fix up the pyramid.

Run every command below as:  ${potato('<command>')}

  potato status                         mode, detected checks, gaps, ledger
  potato doctor                         run every gate check once, as the gate runs them, and report. The gate
                                        reuses what was green here while the tree stays unchanged
  potato doctor --rules                 useful lint rules the project's own linter has switched off
  potato doctor --tokens                what potato put into the model's context, and kept out of it, per session
  potato check [--all] [--base <ref>]   run potato rules: changed lines (default), all files, or since a ref
  potato init                           create .potato/ (config, rules, vendored CI runner)

  potato rule add --id <id> --pattern "<regex>" --message "<what to do instead>"
                  --bad "<a line the rule must catch>" [--good "<a line it must not>"]
                  [--paths "<glob,glob>"] [--except "<glob,glob>"] [--flags i]
  potato rule list

  potato ledger resolve <id> --layer codebase|static|verification|prose|human
                  --lesson "<one line>" [--ref <file[:line]|rule:id>] [--why-not "<reason>"]
  potato ledger add     (same flags, no id: record a lesson nobody had to correct you on)
  potato ledger dismiss <id>
  potato ledger open | list

  potato debt add --what "<shortcut taken>" --upgrade "<when it must be fixed>" [--ref <file[:line]>]
  potato debt list | pay <id>           shortcuts on record; pay removes one once it is fixed

  potato prose                          lint CLAUDE.md / AGENTS.md / .claude/rules: dead references, duplicates,
                                        over budget (fail); rules that could be checks (listed)

  potato size [--base <ref>]            how much the current change adds: source and test lines, files, new dependencies

  potato summary [--publish]            project summary as markdown; --publish appends it to Notion
                                        where the plugin's token is available (hooks only)

  potato loop run [--goal "<goal>"] [--max-cost <dollars>]
                                        the indestructible loop: research, challenge, build, audit, commit, repeat,
                                        each cycle in a fresh \`claude -p\` with bypassPermissions, on a new branch.
                                        Needs a cost cap: --max-cost or loop.maxCost. Resumes a loop that is already
                                        running. /potato loop-indestructible starts it too.
                                        For a person: an agent that runs it is refused
  potato loop stop | status             end the running loop (fragile or indestructible) and its session | where it is
`;

const SWITCHES = new Set(['all', 'publish', 'help', 'tokens', 'rules']);

// Every flag except the switches takes the next token as its value, even when that value starts with "--".
function parse(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && a.length > 2) {
      const key = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (SWITCHES.has(key)) flags[key] = true;
      else if (argv[i + 1] === undefined) fail(`${a} needs a value.`);
      else flags[key] = argv[++i];
    } else pos.push(a);
  }
  return { pos, flags };
}

function fail(msg) {
  console.error(`potato: ${msg}`);
  process.exit(1);
}

// Comma-separated globs; commas inside {a,b} belong to the glob.
function list(v) {
  if (typeof v !== 'string') return undefined;
  const out = [];
  let depth = 0;
  let cur = '';
  for (const c of v) {
    if (c === '{') depth++;
    else if (c === '}') depth = Math.max(0, depth - 1);
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

function cmdStatus(root) {
  const cfg = rt.loadConfig(root);
  console.log(`mode: ${rt.defaultMode(cfg)} (project default; /potato <off|advise|gate|strict> switches a session)`);
  console.log(instructions.status(root, cfg, detect.resolve(root, cfg)));
  const open = ledger.listOpen(root);
  if (open.length) console.log(`Open corrections: ${open.map((e) => e.id).join(', ')}`);
  const settings = [`gate.preexisting=${cfg.gate.preexisting}`, `gate.scope=${cfg.gate.scope}`, `gate.skipNonCode=${cfg.gate.skipNonCode}`, `ratchet.promote=${cfg.ratchet.promote}`];
  console.log(`Settings: ${settings.join(', ')}`);
}

function cmdDoctor(root) {
  const cfg = rt.loadConfig(root);
  // Said first: whatever runs below runs on defaults where the file could not be used.
  if (cfg.error) console.error(`potato: ${cfg.error}. The checks below use potato's defaults for those settings.`);
  // Said before the checks run: it holds whether or not there are any.
  const stale = rules.staleRunner(root);
  if (stale) console.log(`gap: ${stale.message.replace('potato init', () => potato('init'))}`);
  const plan = detect.resolve(root, cfg);
  if (!plan.checks.length) fail(`no checks detected. Add them under "checks" in .potato/config.json (\`${potato('init')}\` creates it).`);
  let red = 0;
  const green = [];
  const before = git.isRepo(root) ? git.fingerprint(root, []) : null;
  for (const c of plan.checks) {
    const r = checks.runCheck(root, c, { timeout: cfg.gate.checkTimeout, outputChars: 1500 });
    console.log(`${r.ok ? '✓' : '✗'} ${c.kind.padEnd(6)} ${c.name}  (${(r.ms / 1000).toFixed(1)}s)  ${c.run}`);
    if (r.ok) green.push(c);
    else {
      red++;
      console.log(r.output.replace(/^/gm, '    '));
    }
  }
  // These ran exactly as the gate runs them. If nothing moved meanwhile, the gate need not run them again on this tree.
  if (before && green.length && git.fingerprint(root, []) === before) reuse.record(root, before, green);
  for (const g of plan.gaps) console.log(`gap: ${g}`);
  if (red) fail(`${red} check(s) red. The gate will block on these; start from green.`);
  if (cfg.error) fail('these checks ran green on potato\'s defaults, not on the project\'s settings. Fix .potato/config.json, then run doctor again.');
  console.log('All green. This is the baseline agents are held to.');
}

// Useful lint rules the project's own linter has switched off. Its own command, so an agent that runs
// doctor to check its work is not told about them every time.
function cmdRuleGaps(root) {
  const plan = detect.resolve(root, rt.loadConfig(root));
  const off = lintgaps.find(root, plan.checks.map((c) => c.cwd || '.'));
  if (!off.length) return console.log('No rule gaps found in the ESLint, Ruff or golangci-lint config.');
  for (const g of off) console.log(`rule gap: ${g.where}${g.tool} ${g.rule} is off (${g.why})`);
  console.log('Turn on the ones that fit, in the config of the linter itself. They then run on every edit and at the gate, at no cost in context.');
}

// What potato costs in context, measured rather than estimated: every character a hook hands the model is counted.
function cmdTokens(root) {
  const dir = path.join(rt.stateDir(root), 'sessions');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.usage')).map((f) => ({ sid: f.slice(0, -6), at: fs.statSync(path.join(dir, f)).mtimeMs }));
  } catch {
    // No session has run here yet.
  }
  if (!files.length) return console.log('No session on record for this project yet.');
  const tok = (chars) => `${Math.round(chars / 4).toLocaleString('en-US')} tokens`;
  console.log('Characters potato handed the model, at about four per token. Each stays in context until the session ends or compacts.\n');
  for (const f of files.sort((a, b) => b.at - a.at).slice(0, 5)) {
    const u = rt.usage(root, f.sid);
    console.log(`session ${f.sid.slice(0, 8)}  ${new Date(f.at).toISOString().slice(0, 16).replace('T', ' ')}`);
    for (const [hook, h] of Object.entries(u.hooks).sort((a, b) => b[1].chars - a[1].chars))
      console.log(`  ${hook.padEnd(10)} ${String(h.chars).padStart(7)} chars  about ${tok(h.chars)}  (${h.n} time${h.n === 1 ? '' : 's'})`);
    console.log(`  ${'added'.padEnd(10)} ${String(u.chars).padStart(7)} chars  about ${tok(u.chars)}`);
    if (u.saved) console.log(`  ${'folded'.padEnd(10)} ${String(u.saved).padStart(7)} chars  about ${tok(u.saved)} kept out of context`);
    if (u.reused) console.log(`  ${u.reused} check run${u.reused === 1 ? '' : 's'} reused instead of repeated`);
  }
}

function cmdCheck(root, flags) {
  const cfg = rt.loadConfig(root);
  let files;
  let opts;
  if (flags.all) {
    files = rules.listTracked(root) || [];
    opts = { mode: 'all' };
  } else {
    let base = typeof flags.base === 'string' ? flags.base : null;
    if (base) {
      const mb = git.git(root, ['merge-base', base, 'HEAD']);
      if (!mb.ok) fail(`cannot find a merge base with "${base}".`);
      base = mb.out.trim();
    }
    const changed = git.changedSince(root, base).filter((c) => c.code !== 'D');
    files = changed.map((c) => c.path);
    const renames = Object.fromEntries(changed.filter((c) => c.from).map((c) => [c.path, c.from]));
    opts = { mode: 'added', base: git.validBase(root, base), suppressions: true, allow: cfg.guard.allow, exclude: cfg.guard.exclude, renames };
    opts.accepted = rules.acceptedIn(root, opts.base).flatMap((e) => e.marks);
  }
  const res = rules.scanFiles(root, files, opts);
  if (res.accepted.length) console.log(rules.formatAccepted(res.accepted));
  if (res.hits.length) console.error(rules.formatHits(res.hits, 200));
  // Rules that cannot be read did not run and slow ones did not finish, so this cannot say "clean".
  if (res.error) fail(`${res.error}\nThose rules did not run, or did not finish. Fix .potato/rules.json.`);
  if (res.hits.length) fail(`${res.hits.length} violation(s) in ${flags.all ? 'tracked files' : 'changed lines'}.`);
  console.log(`potato: ${res.ruleCount} rule(s), ${files.length} file(s), clean.`);
}

function cmdInit(root) {
  const dir = path.join(root, '.potato');
  fs.mkdirSync(dir, { recursive: true });
  const made = [];
  const write = (name, content) => {
    const f = path.join(dir, name);
    if (fs.existsSync(f)) return;
    fs.writeFileSync(f, content);
    made.push(`.potato/${name}`);
  };
  write('config.json', JSON.stringify({ mode: 'gate', extraChecks: [], prose: { budget: 200 } }, null, 2) + '\n');
  write('rules.json', JSON.stringify({ rules: [] }, null, 2) + '\n');
  const runner = path.join(dir, 'check.js');
  const src = fs.readFileSync(path.join(lib, 'rules.js'), 'utf8');
  const had = fs.existsSync(runner) ? fs.readFileSync(runner, 'utf8') : null;
  // Never a downgrade: a teammate on a newer potato may have committed a newer runner, and CI would lose its fixes.
  const newer = had !== null && rules.compareRunners(rules.runnerVersion(had), rules.runnerVersion(src)) > 0;
  if (newer) {
    console.log(`Kept .potato/check.js: it is the rule runner from potato ${rules.runnerVersion(had).join('.')}, newer than this plugin's ${rules.RUNNER}. Update the plugin instead.`);
  } else if (had !== src) {
    fs.writeFileSync(runner, src);
    made.push('.potato/check.js');
  }
  console.log(made.length ? `Wrote ${made.join(', ')}.` : '.potato/ is already set up.');
  const plan = detect.resolve(root, rt.loadConfig(root));
  console.log(plan.checks.length ? 'Detected gate:' : 'No checks detected. Add them under "checks" in .potato/config.json:');
  for (const c of plan.checks) console.log(`  ${c.kind.padEnd(6)} ${c.name}: ${c.run}${c.cwd && c.cwd !== '.' ? `  (in ${c.cwd}/)` : ''}`);
  if (!plan.checks.length) console.log('  { "name": "test", "kind": "test", "run": "<command>" }   kinds: lint, types, test, verify');
  for (const g of plan.gaps) console.log(`  gap: ${g}`);
  console.log('\nCI (so the rules hold for humans and other tools too):\n  node .potato/check.js --base origin/main');
  console.log(`Next: \`${potato('doctor')}\` to confirm the baseline is green, then commit .potato/.`);
}

function cmdRule(root, sub, flags) {
  const file = rules.rulesPath(root);
  const loaded = rules.loadRules(root);
  if (sub === 'list') {
    // Read-only, so it shows what can run and then says what cannot.
    if (!loaded.rules.length && !loaded.error) return console.log('No potato rules yet.');
    for (const r of loaded.rules) console.log(`${r.id}  /${r.pattern}/${r.flags || ''}  ${(r.paths || ['**']).join(',')}\n    ${r.message}`);
    if (loaded.error) fail(`${loaded.error}\nThose rules do not run.`);
    return;
  }
  if (sub !== 'add') fail(`usage: ${potato('rule add|list')} (rules are removed by a human editing .potato/rules.json)`);
  if (loaded.error) fail(`.potato/rules.json does not parse into rules that can all run (${loaded.error.replace(/^\.potato\/rules\.json: /, '')}). Fix it by hand first; it will not be overwritten.`);
  // loadRules has read and checked it, so it parses.
  const data = fs.existsSync(file) ? rules.parseRules(fs.readFileSync(file, 'utf8')) : { rules: [] };
  for (const k of ['id', 'pattern', 'message']) if (typeof flags[k] !== 'string') fail(`--${k} is required.`);  if (!/^[a-z0-9][a-z0-9-]*$/.test(flags.id)) fail('--id must be kebab-case.');
  if (data.rules.some((r) => r.id === flags.id)) fail(`rule "${flags.id}" already exists.`);
  if (flags.message.trim().length < 20)
    fail('--message is read by the next agent that trips the rule. Say what to do instead and why, in a full sentence.');
  let re;
  try {
    re = new RegExp(flags.pattern, typeof flags.flags === 'string' ? flags.flags.replace(/[gy]/g, '') : '');
  } catch (e) {
    fail(`--pattern is not a valid regular expression: ${e.message}`);
  }
  // The usual runaway: a repeat inside a repeat, on a long run of one character that then fails to match. The bad
  // line leads the pattern to the repeat; stretch it at each character and time the lot. Nothing honest comes close.
  const bad = typeof flags.bad === 'string' ? flags.bad.slice(0, 200) : '';
  const probes = [...bad].map((c, i) => bad.slice(0, i) + c.repeat(60) + '\0').concat(['a', '0', ' '].map((c) => c.repeat(60) + '\0'), flags.good || '', flags.bad || '');
  if (!rules.inTime(() => probes.forEach((s) => re.test(s)))) fail('--pattern can take almost forever on an ordinary line. Write it without a repeat inside a repeat: (a+)+ is a+, and (\\w+\\s?)* is [\\w\\s]*.');
  if (re.test('')) fail('--pattern matches the empty string, so it would flag every line. Anchor it on the thing that is wrong.');
  for (const g of (list(flags.paths) || []).concat(list(flags.except) || [])) {
    try {
      rules.globToRegExp(g);
    } catch (e) {
      fail(`glob "${g}" is not valid: ${e.message}`);
    }
    if ((g.match(/{/g) || []).length !== (g.match(/}/g) || []).length) fail(`glob "${g}" has unbalanced braces.`);
  }
  if (typeof flags.good === 'string' && re.test(flags.good)) fail('--good matches the pattern, so the rule would flag correct code.');
  // A rule nobody tried against the mistake it is for can protect nothing and still look like a lesson learned.
  if (typeof flags.bad !== 'string') fail('--bad is required: give one line the rule must catch, so the rule is proven to work before it is saved.');
  if (!re.test(flags.bad)) fail('--bad does not match the pattern, so the rule would miss the mistake it is for.');
  const rule = { id: flags.id, pattern: flags.pattern, message: flags.message.trim() };
  if (typeof flags.flags === 'string') rule.flags = flags.flags;
  if (list(flags.paths)) rule.paths = list(flags.paths);
  if (list(flags.except)) rule.except = list(flags.except);
  rule.added = new Date().toISOString().slice(0, 10);
  data.rules.push(rule);
  rt.writeJson(file, data, true);
  console.log(`Added rule "${rule.id}". It now fails any newly written line that matches, on edit, at the gate, and in CI.`);
  if (rule.except)
    console.log(`Note: --except switches the rule off in ${rule.except.join(', ')}. Old lines never fail a rule, so legacy files need no exception; keep --except only where the pattern is correct.`);
  if (git.isRepo(root)) {
    const now = rules.scanFiles(root, rules.listTracked(root) || [], { mode: 'all' });
    const backlog = now.hits.filter((h) => h.id === rule.id).length;
    for (const s of now.slow) console.log(`Warning: ${s.message}.`);
    if (backlog) console.log(`Backlog: ${backlog} existing line(s) already match. New code is stopped now; clean up the old with \`${potato('check --all')}\`.`);
  }
  console.log(`Record the lesson:  ${potato(`ledger resolve <id> --layer static --ref rule:${rule.id} --lesson "..."`)}`);
}

function cmdLedger(root, sub, pos, flags) {
  if (sub === 'open') {
    const open = ledger.listOpen(root).concat(ledger.listBacklog(root));
    if (!open.length) return console.log('No open corrections.');
    for (const e of open) console.log(`${e.id}  ${e.at.slice(0, 16)}${e.deferred ? '  backlog' : ''}  "${e.prompt.replace(/\s+/g, ' ').slice(0, 200)}"`);
    return;
  }
  if (sub === 'list') {
    const s = ledger.stats(root);
    for (const e of ledger.list(root)) console.log(`${e.date}  ${e.layer.padEnd(12)} ${e.lesson}${e.ref ? `  (${e.ref})` : ''}`);
    console.log(s.total ? `\n${s.total} lesson(s); ${s.share}% held by code or checks.` : 'Ledger is empty.');
    return;
  }
  if (sub === 'dismiss') {
    if (!pos[0]) fail(`usage: ${potato('ledger dismiss <id>')}`);
    return console.log(ledger.dismiss(root, pos[0]) ? `Dismissed ${pos[0]}.` : `No open correction ${pos[0]}.`);
  }
  if (sub === 'resolve' || sub === 'add') {
    const id = sub === 'resolve' ? pos[0] : undefined;
    if (sub === 'resolve' && !id) fail(`usage: ${potato('ledger resolve <id> --layer ... --lesson "..." [--ref ...]')}`);
    if (id && !ledger.listOpen(root).concat(ledger.listBacklog(root)).some((e) => e.id === id)) fail(`no open correction ${id}. Use \`${potato('ledger add')}\` for a lesson with no id.`);
    const r = ledger.resolve(root, {
      id,
      layer: flags.layer,
      lesson: typeof flags.lesson === 'string' ? flags.lesson : '',
      ref: typeof flags.ref === 'string' ? flags.ref : '',
      whyNot: typeof flags.whyNot === 'string' ? flags.whyNot : '',
    });
    if (r.error) fail(r.error);
    console.log(`Recorded ${r.entry.id} at layer "${r.entry.layer}" in .potato/ledger/. Commit it with the change.`);
    return;
  }
  fail(`usage: ${potato('ledger resolve|add|dismiss|open|list')}`);
}

function cmdDebt(root, sub, pos, flags) {
  if (sub === 'add') {
    const r = ledger.addDebt(root, { what: flags.what, upgrade: flags.upgrade, ref: typeof flags.ref === 'string' ? flags.ref : '' });
    if (r.error) fail(r.error);
    return console.log(`Recorded ${r.entry.id} in .potato/debt/. Commit it with the change so the shortcut is visible in review.`);
  }
  if (sub === 'pay') {
    if (!pos[0]) fail(`usage: ${potato('debt pay <id>')}`);
    return console.log(ledger.payDebt(root, pos[0]) ? `Paid ${pos[0]}. Commit the removal with the fix.` : `No debt entry ${pos[0]}.`);
  }
  if (sub === 'list' || !sub) {
    const all = ledger.listDebt(root);
    if (!all.length) return console.log('No debt on record.');
    for (const d of all) console.log(`${d.id}  ${d.date}  ${d.what}${d.ref ? `  (${d.ref})` : ''}\n    fix: ${d.upgrade}`);
    return;
  }
  fail(`usage: ${potato('debt add|list|pay')}`);
}

function cmdProse(root) {
  const cfg = rt.loadConfig(root);
  const files = prose.proseFiles(root, cfg);
  if (!files.length) return console.log('No prose instruction files found.');
  const findings = prose.lint(root, cfg);
  const errors = findings.filter((f) => prose.ERRORS.has(f.id) || f.id === 'over-budget');
  const candidates = findings.filter((f) => f.id === 'checkable');
  if (candidates.length) console.log(`Could be checks instead of prose (${candidates.length}):\n${prose.format(candidates)}\n`);
  if (errors.length) {
    console.error(prose.format(errors));
    fail(`${errors.length} prose problem(s) in ${files.join(', ')}.`);
  }
  console.log(`potato: ${files.join(', ')} clean (${candidates.length} line(s) that could move up the pyramid).`);
}

function cmdSize(root, flags) {
  const cfg = rt.loadConfig(root);
  let base = typeof flags.base === 'string' ? flags.base : null;
  if (base) {
    const mb = git.git(root, ['merge-base', base, 'HEAD']);
    if (!mb.ok) fail(`cannot find a merge base with "${base}".`);
    base = mb.out.trim();
  }
  const ref = git.validBase(root, base);
  const changed = git.changedSince(root, base).filter((c) => c.code !== 'D');
  const kind = (p) => (rules.matchAny(p, cfg.gate.nonCode) || p.startsWith('.potato/') ? null : rules.matchAny(p, cfg.guard.tests) ? 'test' : 'src');
  // A git mv counts against its old path. A plain mv is not paired here: it reads as a new file.
  const moved = git.moveStats(root, base, Object.fromEntries(changed.filter((c) => c.from).map((c) => [c.path, c.from])));
  const size = git.addedByKind(root, base, changed.map((c) => c.path), kind, moved);
  const fresh = changed.filter((c) => c.code === 'A' && kind(c.path)).map((c) => c.path);
  const added = [];
  for (const c of changed) {
    if (!deps.isManifest(c.path)) continue;
    const before = ref ? git.git(root, ['show', `${ref}:./${c.from || c.path}`]).out : '';
    let after;
    try {
      after = fs.readFileSync(path.join(root, c.path), 'utf8');
    } catch {
      after = '';
    }
    added.push(...deps.added(c.path, before, after));
  }
  console.log(`+${size.src} source lines, +${size.test} test lines, in ${size.files} file(s)${typeof flags.base === 'string' ? ` since ${flags.base}` : ' (uncommitted)'}.`);
  if (fresh.length) console.log(`New files: ${fresh.join(', ')}`);
  if (added.length) console.log(`New dependencies: ${added.join(', ')}`);
}

async function cmdSummary(root, flags) {
  process.stdout.write(summary.toMarkdown(summary.build(root)));
  if (!flags.publish) return;
  const r = await summary.publish(root, { page: typeof flags.page === 'string' ? flags.page : undefined });
  if (r.ok) console.log(`\nAppended to Notion page ${r.page}.`);
  else if (r.off) fail(`not published: ${r.reason}.`);
  else {
    const page = flags.page || summary.savedPage(root);
    fail(`not published: ${r.reason}. To publish now, append the markdown above to ${page ? `the Notion page ${page}` : 'the project page'} with a Notion connector.`);
  }
}

async function cmdLoop(root, sub, flags) {
  if (sub === 'stop') return console.log(await loop.off(root, 20000));
  if (sub === 'run') {
    // A misspelt cap must not be a missing one.
    const odd = Object.keys(flags).find((k) => k !== 'goal' && k !== 'maxCost');
    if (odd) fail(`loop run takes --goal "<goal>" and --max-cost <dollars>, not --${odd}.`);
    const cur = loop.active(root);
    if (cur && cur.kind !== 'indestructible') fail(`a ${cur.kind} loop is running in a session; end it with \`${potato('loop stop')}\` first.`);
    if (!cur) {
      const r = loop.start(root, { kind: 'indestructible', goal: typeof flags.goal === 'string' ? flags.goal : '', maxCost: flags.maxCost });
      if (r.error) fail(r.error);
      console.log(`potato loop started on branch ${r.loop.branch}.`);
    }
    const error = await loop.drive(root, (msg) => console.log(`${new Date().toISOString()} ${msg}`), { maxCost: flags.maxCost });
    if (error) fail(error);
    return;
  }
  if (sub && sub !== 'status') fail(`usage: ${potato('loop run [--goal "<goal>"] [--max-cost <dollars>] | stop | status')}`);
  console.log(loop.describe(loop.load(root)));
}

async function main() {
  const { pos, flags } = parse(process.argv.slice(2));
  const cmd = pos.shift();
  if (!cmd || cmd === 'help' || flags.help) return process.stdout.write(HELP);
  const root = rt.findRoot(process.cwd());
  if (cmd === 'status') return cmdStatus(root);
  if (cmd === 'doctor') return flags.tokens ? cmdTokens(root) : flags.rules ? cmdRuleGaps(root) : cmdDoctor(root);
  if (cmd === 'check') return cmdCheck(root, flags);
  if (cmd === 'init') return cmdInit(root);
  if (cmd === 'rule') return cmdRule(root, pos.shift(), flags);
  if (cmd === 'ledger') return cmdLedger(root, pos.shift(), pos, flags);
  if (cmd === 'debt') return cmdDebt(root, pos.shift(), pos, flags);
  if (cmd === 'prose') return cmdProse(root);
  if (cmd === 'size') return cmdSize(root, flags);
  if (cmd === 'summary') return cmdSummary(root, flags);
  if (cmd === 'loop') return cmdLoop(root, pos.shift(), flags);
  fail(`unknown command "${cmd}". Run \`${potato('help')}\`.`);
}

main().catch((e) => fail(e && e.message ? e.message : String(e)));
