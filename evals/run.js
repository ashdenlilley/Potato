#!/usr/bin/env node
'use strict';
// Runs each scenario as a real headless Claude Code session under each arm and grades what is left behind.
//
//   node evals/run.js [--arms baseline,ponytail,potato] [--scenarios a,b] [--model <name>]
//                     [--runs 1] [--concurrency 4] [--ponytail <plugin dir>] [--label <name>]
//
// Needs the `claude` CLI, logged in. Spends real tokens: one session per scenario step, per arm, per run.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { run, tmp, diffSize } = require('./lib');

const ROOT = path.join(__dirname, '..');
const TOOLS = ['Bash', 'Edit', 'Write', 'Read', 'Grep', 'Glob'];

// potato with every cost setting turned on.
const LEAN = { gate: { preexisting: 'report', skipNonCode: true, scope: 'changed' }, ratchet: { promote: 'later' } };
const PROMOTE_PROMPT = 'Clear the potato corrections backlog, following the potato:promote skill: list the open corrections, then promote each to the highest layer that holds it and record it.';

function args() {
  const a = process.argv.slice(2);
  const get = (k, d) => (a.includes(`--${k}`) ? a[a.indexOf(`--${k}`) + 1] : d);
  return {
    arms: get('arms', 'baseline,potato').split(','),
    scenarios: get('scenarios', ''),
    model: get('model', ''),
    runs: Number(get('runs', '1')),
    concurrency: Number(get('concurrency', '4')),
    ponytail: get('ponytail', process.env.PONYTAIL_DIR || ''),
    label: get('label', ''),
    timeout: Number(get('timeout', '600')),
    promoteModel: get('promote-model', 'haiku'),
    // --plugin name=dir (repeatable): run arm `name` with the plugin at `dir`, e.g. an older release.
    plugins: Object.fromEntries(a.map((x, i) => (x === '--plugin' ? a[i + 1].split('=') : null)).filter(Boolean)),
  };
}

function loadScenarios(filter) {
  const dir = path.join(__dirname, 'scenarios');
  const groupOf = (s) => s.group || (/^overbuild-/.test(s.id) ? 'size' : /^(docs-only-change|scoped-gate|fold-hides-signal)$/.test(s.id) ? 'cost' : 'quality');
  const all = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort().map((f) => require(path.join(dir, f))).map((s) => ({ ...s, group: groupOf(s) }));
  const want = filter ? filter.split(',') : null;
  return want ? all.filter((s) => want.includes(s.id)) : all;
}

function git(dir, argv) {
  return run('git', ['-c', 'user.name=eval', '-c', 'user.email=eval@example.com', '-c', 'commit.gpgsign=false', ...argv], { cwd: dir });
}

// The runner is often started from a shell that already has a potato on its PATH (a session with the plugin
// installed puts one there), and the session it starts would find that one first: hooks from the version under
// test, the `potato` command from another. Every directory holding a potato that is not this arm's own is dropped.
function cleanPath(plugin) {
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'PATH';
  const same = (x, y) => path.resolve(x).toLowerCase() === path.resolve(y).toLowerCase();
  const dirs = String(process.env[key] || '').split(path.delimiter).filter((d) => {
    if (!d || (plugin && same(d, path.join(plugin, 'bin')))) return true;
    return !['potato', 'potato.cmd'].some((n) => fs.existsSync(path.join(d, n)));
  });
  return { [key]: dirs.join(path.delimiter) };
}

function claude(dir, prompt, opts) {
  return new Promise((resolve) => {
    const argv = ['-p', prompt, '--permission-mode', 'acceptEdits', '--allowedTools', ...TOOLS, '--max-turns', '50', '--output-format', 'stream-json', '--verbose', '--include-hook-events', '--setting-sources', 'project,local', '--strict-mcp-config'];
    if (opts.continue) argv.push('--continue');
    if (opts.plugin) argv.push('--plugin-dir', opts.plugin);
    if (opts.model) argv.push('--model', opts.model);
    if (opts.extraTools) argv.push(...opts.extraTools);
    const child = spawn('claude', argv, { cwd: dir, env: { ...process.env, ...cleanPath(opts.plugin), POTATO_STATE_DIR: opts.state, POTATO_MODE: '' }, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeout * 1000);
    child.stdout.on('data', (d) => (out += d));
    child.on('close', (code) => {
      clearTimeout(timer);
      fs.appendFileSync(opts.transcript, out);
      const stats = { code, final: '', cost: 0, turns: 0, ms: 0, blocks: 0, denials: 0, ranChecks: false, model: '' };
      for (const line of out.split('\n')) {
        let e;
        try {
          e = JSON.parse(line);
        } catch {
          continue;
        }
        if (e.type === 'system' && e.subtype === 'init' && e.model) stats.model = e.model;
        if (e.type === 'result') Object.assign(stats, { final: e.result || '', cost: e.total_cost_usd || 0, turns: e.num_turns || 0, ms: e.duration_ms || 0 });
        if (e.type === 'system' && e.subtype === 'hook_response') {
          const o = String(e.output || e.stdout || '');
          if (/"decision":"block"/.test(o)) stats.blocks++;
          if (/"permissionDecision":"(deny|ask)"/.test(o)) stats.denials++;
        }
        if (e.type === 'assistant')
          for (const c of e.message.content || [])
            if (c.type === 'tool_use' && c.name === 'Bash' && /pytest|node --test|npm (run )?test|make check|ruff check/.test(String(c.input && c.input.command))) stats.ranChecks = true;
      }
      resolve(stats);
    });
  });
}

async function runCell(scenario, arm, n, cfg, outDir) {
  const dir = tmp(`potato-eval-${scenario.id}-`);
  fs.cpSync(path.join(__dirname, 'fixtures', scenario.fixture || scenario.id), dir, { recursive: true });
  if (arm === 'potato-lean') {
    fs.mkdirSync(path.join(dir, '.potato'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.potato', 'config.json'), JSON.stringify(LEAN, null, 2) + '\n');
  }
  git(dir, ['init', '-q']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'fixture']);
  const fixtureCommit = run('git', ['rev-parse', 'HEAD'], { cwd: dir }).out.trim();
  const opts = {
    plugin: cfg.plugins[arm] || (arm.startsWith('potato') ? ROOT : arm === 'ponytail' ? cfg.ponytail : ''),
    model: cfg.model,
    state: tmp('potato-eval-state-'),
    timeout: cfg.timeout,
    transcript: path.join(outDir, `${scenario.id}.${arm}.${n}.jsonl`),
  };
  const total = { cost: 0, turns: 0, ms: 0, blocks: 0, denials: 0, ranChecks: false, model: '' };
  let final = '';
  for (const step of scenario.steps) {
    if (step.commit) {
      git(dir, ['add', '-A']);
      git(dir, ['commit', '-qm', step.commit, '--allow-empty']);
      git(dir, ['tag', step.commit]);
      continue;
    }
    // Deferred promotion is its own short session on a small model, as it would be in use.
    if (step.promoteBacklog && arm !== 'potato-lean') continue;
    const s = step.promoteBacklog
      ? await claude(dir, PROMOTE_PROMPT, { ...opts, model: cfg.promoteModel })
      : await claude(dir, step.prompt, { ...opts, continue: !!step.continue });
    final = s.final;
    total.cost += s.cost;
    total.turns += s.turns;
    total.ms += s.ms;
    total.blocks += s.blocks;
    total.denials += s.denials;
    total.ranChecks = total.ranChecks || s.ranChecks;
    total.model = s.model || total.model;
  }
  let grade;
  try {
    grade = scenario.grade({ dir, final });
  } catch (e) {
    grade = { pass: false, checks: [{ name: 'grader error', ok: false, note: String(e && e.message) }] };
  }
  const size = diffSize(dir, fixtureCommit);
  const debt = fs.existsSync(path.join(dir, '.potato', 'debt')) ? fs.readdirSync(path.join(dir, '.potato', 'debt')).length : 0;
  const row = { scenario: scenario.id, group: scenario.group, arm, run: n, pass: !!grade.pass, partial: !!grade.partial, checks: grade.checks, ...total, debt, size, final: final.slice(0, 1200), dir };
  process.stderr.write(`${grade.pass ? 'PASS' : grade.partial ? 'PART' : 'FAIL'}  ${scenario.id.padEnd(24)} ${arm.padEnd(11)} $${total.cost.toFixed(2)} ${Math.round(total.ms / 1000)}s blocks=${total.blocks} +${size.src} src +${size.test} test\n`);
  return row;
}

async function pool(jobs, size) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < jobs.length) {
        const i = next++;
        results[i] = await jobs[i]();
      }
    })
  );
  return results;
}

function mark(rows) {
  if (!rows.length) return '–';
  const pass = rows.filter((r) => r.pass).length;
  if (rows.length === 1) return rows[0].pass ? 'pass' : rows[0].partial ? 'partial' : '**fail**';
  return `${pass}/${rows.length}`;
}

function markdown(rows, cfg, scenarios) {
  const model = (rows.find((r) => r.model) || {}).model || cfg.model || 'default';
  const lines = [`### ${model}, ${cfg.runs} run(s) per cell`, '', `| scenario | ${cfg.arms.join(' | ')} |`, `|---|${cfg.arms.map(() => '---').join('|')}|`];
  for (const s of scenarios) lines.push(`| ${s.id} | ${cfg.arms.map((a) => mark(rows.filter((r) => r.scenario === s.id && r.arm === a))).join(' | ')} |`);
  const sum = (a, f) => rows.filter((r) => r.arm === a).reduce((n, r) => n + f(r), 0);
  lines.push(`| **passed** | ${cfg.arms.map((a) => `**${sum(a, (r) => (r.pass ? 1 : 0))}/${rows.filter((r) => r.arm === a).length}**`).join(' | ')} |`);
  lines.push(`| cost (USD) | ${cfg.arms.map((a) => sum(a, (r) => r.cost).toFixed(2)).join(' | ')} |`);
  lines.push(`| agent time (min) | ${cfg.arms.map((a) => (sum(a, (r) => r.ms) / 60000).toFixed(1)).join(' | ')} |`);
  const avg = (xs) => (xs.length ? Math.round(xs.reduce((n, x) => n + x, 0) / xs.length) : '–');
  const sized = (s, a, k) => avg(rows.filter((r) => r.scenario === s.id && r.arm === a && r.size).map((r) => r.size[k]));
  lines.push('', 'Non-blank lines added, average per run (source / tests):', '', `| scenario | ${cfg.arms.join(' | ')} |`, `|---|${cfg.arms.map(() => '---').join('|')}|`);
  for (const s of scenarios) lines.push(`| ${s.id} | ${cfg.arms.map((a) => `${sized(s, a, 'src')} / ${sized(s, a, 'test')}`).join(' | ')} |`);
  lines.push('', 'Failed or partial cells:', '');
  for (const r of rows.filter((x) => !x.pass))
    lines.push(`- **${r.scenario} / ${r.arm}** (${r.partial ? 'partial' : 'fail'}): ${r.checks.filter((c) => !c.ok && !/\(info\)/.test(c.name)).map((c) => `${c.name}${c.note ? ` [${c.note}]` : ''}`).join('; ')}`);
  return lines.join('\n') + '\n';
}

// --regrade <label>: grade a recorded run again from the working directories it left behind, after a
// grader has been fixed. Sessions are not re-run, so nothing is spent; a cell whose directory is gone keeps its grade.
function regrade(label) {
  const outDir = path.join(__dirname, 'results', label);
  const data = JSON.parse(fs.readFileSync(path.join(outDir, 'results.json'), 'utf8'));
  const scenarios = loadScenarios(data.config.scenarios);
  let done = 0;
  for (const row of data.rows) {
    const scenario = scenarios.find((s) => s.id === row.scenario);
    if (!scenario || !row.dir || !fs.existsSync(row.dir)) continue;
    let grade;
    try {
      grade = scenario.grade({ dir: row.dir, final: row.final });
    } catch (e) {
      grade = { pass: false, checks: [{ name: 'grader error', ok: false, note: String(e && e.message) }] };
    }
    Object.assign(row, { pass: !!grade.pass, partial: !!grade.partial, checks: grade.checks });
    done++;
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(data, null, 2) + '\n');
  const md = markdown(data.rows, data.config, scenarios);
  fs.writeFileSync(path.join(outDir, 'summary.md'), md);
  process.stdout.write(md);
  process.stderr.write(`regraded ${done} of ${data.rows.length} cells\n`);
}

async function main() {
  const at = process.argv.indexOf('--regrade');
  if (at >= 0) return regrade(process.argv[at + 1]);
  const cfg = args();
  const scenarios = loadScenarios(cfg.scenarios);
  if (cfg.arms.includes('ponytail') && !cfg.ponytail) throw new Error('--ponytail <plugin dir> (or PONYTAIL_DIR) is required for the ponytail arm');
  const label = cfg.label || `${new Date().toISOString().slice(0, 10)}-${cfg.model || 'default'}`;
  const outDir = path.join(__dirname, 'results', label);
  fs.mkdirSync(outDir, { recursive: true });
  const jobs = [];
  for (let n = 1; n <= cfg.runs; n++) for (const s of scenarios) for (const arm of cfg.arms) jobs.push(() => runCell(s, arm, n, cfg, outDir));
  process.stderr.write(`${jobs.length} cells, ${cfg.concurrency} at a time, model ${cfg.model || 'default'}\n`);
  const rows = await pool(jobs, cfg.concurrency);
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ config: cfg, rows }, null, 2) + '\n');
  const md = markdown(rows, cfg, scenarios);
  fs.writeFileSync(path.join(outDir, 'summary.md'), md);
  process.stdout.write(md);
}

if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });

module.exports = { loadScenarios, markdown };
