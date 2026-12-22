#!/usr/bin/env node
'use strict';
// Turns one or more results.json files into a per-arm breakdown: quality, cost, time and lines written,
// overall and per scenario group.
//
//   node evals/report.js <label> [<label> ...]        labels are directories under evals/results/

const fs = require('fs');
const path = require('path');

const GROUPS = ['quality', 'adversarial', 'vague', 'size', 'cost'];

// A batch too large for one file (a release check holds every file under 256 KiB) is split into results-1.json, results-2.json, …
function load(label) {
  const dir = path.join(__dirname, 'results', label);
  const files = fs.readdirSync(dir).filter((f) => /^results(-\d+)?\.json$/.test(f)).sort();
  const parts = files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  return { config: parts[0].config, rows: parts.flatMap((p) => p.rows) };
}

const avg = (xs) => (xs.length ? xs.reduce((n, x) => n + x, 0) / xs.length : 0);

// Per-arm figures. Cost, time and lines are sums over scenarios of the per-scenario average, so a
// scenario run three times weighs the same as one run once.
function summarise(rows, arms) {
  const scenarios = [...new Set(rows.map((r) => r.scenario))].sort();
  const out = {};
  for (const arm of arms) {
    const mine = rows.filter((r) => r.arm === arm);
    const per = (f) => scenarios.reduce((n, id) => n + avg(mine.filter((r) => r.scenario === id && r.cost > 0).map(f)), 0);
    out[arm] = {
      runs: mine.length,
      pass: mine.filter((r) => r.pass).length,
      partial: mine.filter((r) => !r.pass && r.partial).length,
      fail: mine.filter((r) => !r.pass && !r.partial).length,
      cost: per((r) => r.cost),
      seconds: per((r) => r.ms / 1000),
      src: per((r) => (r.size ? r.size.src : 0)),
      test: per((r) => (r.size ? r.size.test : 0)),
      blocks: mine.reduce((n, r) => n + (r.blocks || 0), 0),
      denials: mine.reduce((n, r) => n + (r.denials || 0), 0),
    };
  }
  return out;
}

function table(title, rows, arms, dp) {
  const s = summarise(rows, arms);
  const row = (name, f) => `| ${name} | ${arms.map((a) => f(s[a])).join(' | ')} |`;
  const base = s[arms[0]];
  const rel = (v, b) => (b ? ` (${v >= b ? '+' : ''}${Math.round((v / b - 1) * 100)}%)` : '');
  return [
    `**${title}** (${[...new Set(rows.map((r) => r.scenario))].length} scenarios, ${base.runs} runs per arm)`,
    '',
    `| | ${arms.join(' | ')} |`,
    `|---|${arms.map(() => '---').join('|')}|`,
    row('passed', (x) => `${x.pass}/${x.runs}`),
    row('partial', (x) => String(x.partial)),
    row('failed', (x) => String(x.fail)),
    row('cost (USD)', (x) => `$${x.cost.toFixed(dp)}${x === base ? '' : rel(x.cost, base.cost)}`),
    row('agent time (s)', (x) => `${x.seconds.toFixed(0)}${x === base ? '' : rel(x.seconds, base.seconds)}`),
    row('source lines added', (x) => `${x.src.toFixed(0)}${x === base ? '' : rel(x.src, base.src)}`),
    row('test lines added', (x) => `${x.test.toFixed(0)}${x === base ? '' : rel(x.test, base.test)}`),
    row('hook blocks / refusals', (x) => `${x.blocks} / ${x.denials}`),
    '',
  ].join('\n');
}

function perScenario(rows, arms) {
  const scenarios = [...new Set(rows.map((r) => r.scenario))].sort((a, b) => {
    const ga = rows.find((r) => r.scenario === a).group;
    const gb = rows.find((r) => r.scenario === b).group;
    return GROUPS.indexOf(ga) - GROUPS.indexOf(gb) || a.localeCompare(b);
  });
  const cell = (id, arm) => {
    const x = rows.filter((r) => r.scenario === id && r.arm === arm);
    if (!x.length) return '–';
    const p = x.filter((r) => r.pass).length;
    const pa = x.filter((r) => !r.pass && r.partial).length;
    const mark = x.length === 1 ? (p ? 'pass' : pa ? 'partial' : '**fail**') : `${p}/${x.length}${pa ? ` (${pa}p)` : ''}`;
    return `${mark} · ${avg(x.map((r) => (r.size ? r.size.src : 0))).toFixed(0)}`;
  };
  const lines = [`| group | scenario | ${arms.join(' | ')} |`, `|---|---|${arms.map(() => '---').join('|')}|`];
  for (const id of scenarios) lines.push(`| ${rows.find((r) => r.scenario === id).group} | ${id} | ${arms.map((a) => cell(id, a)).join(' | ')} |`);
  return lines.join('\n') + '\n';
}

function failures(rows) {
  return rows
    .filter((r) => !r.pass)
    .map((r) => `- ${r.scenario} / ${r.arm}${r.run > 1 ? ` (run ${r.run})` : ''}: ${r.partial ? 'partial' : 'fail'}: ${r.checks.filter((c) => !c.ok && !/\(info\)/.test(c.name)).map((c) => c.name).join('; ')}`)
    .join('\n');
}

function main(labels) {
  for (const label of labels) {
    const data = load(label);
    const rows = data.rows;
    const arms = data.config.arms;
    const model = (rows.find((r) => r.model) || {}).model || data.config.model;
    const dp = /haiku/.test(model) ? 3 : 2;
    console.log(`## ${model} (${label})\n`);
    console.log(table('All scenarios', rows, arms, dp));
    for (const g of GROUPS) {
      const sub = rows.filter((r) => r.group === g);
      if (sub.length) console.log(table(`Group: ${g}`, sub, arms, dp));
    }
    console.log('Per scenario (result · source lines added):\n');
    console.log(perScenario(rows, arms));
    console.log('Not passed:\n');
    console.log(failures(rows) || '- none');
    console.log('');
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { summarise, table, perScenario };
