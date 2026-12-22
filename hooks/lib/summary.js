'use strict';
// The human-review layer, shrunk: one project summary built from facts the hooks recorded.
// Publishing to Notion is opt-in and needs a token; nothing leaves the machine otherwise.

const path = require('path');
const rt = require('./runtime');
const detect = require('./detect');
const ledger = require('./ledger');
const instructions = require('./instructions');
const { loadRules } = require('./rules');

function pct(a, b) {
  return b ? `${Math.round((a / b) * 100)}%` : 'n/a';
}

// [{ kind: 'h' | 'p' | 'li', text }]
function build(root) {
  const cfg = rt.loadConfig(root);
  const plan = detect.resolve(root, cfg);
  const s = ledger.stats(root);
  const entries = ledger.list(root);
  const events = rt.readEvents(root);
  const gates = events.filter((e) => e.type === 'gate');
  const green = gates.filter((e) => e.result === 'green');
  const guards = events.filter((e) => e.type === 'guard' && e.decision !== 'warn');
  const out = [];
  const h = (text) => out.push({ kind: 'h', text });
  const li = (text) => out.push({ kind: 'li', text });

  out.push({ kind: 'p', text: `Potato summary for ${path.basename(root)}, ${new Date().toISOString().slice(0, 10)}.` });

  h('Where the lessons live');
  if (s.total) {
    li(`${s.total} lessons recorded; ${s.share}% are held by code or checks rather than prose or people.`);
    for (const l of ledger.LAYERS) li(`${l}: ${s.byLayer[l]}`);
  } else {
    li('No lessons recorded yet.');
  }

  h('What gates the work');
  if (plan.checks.length) for (const c of plan.checks) li(`${c.kind}: ${c.name} (${c.run})`);
  else li('No checks detected.');
  li(`${loadRules(root).rules.length} potato rule(s) in .potato/rules.json.`);
  for (const g of plan.gaps) li(`Gap: ${g}`);
  for (const o of instructions.proseStatus(root, cfg)) li(`Prose over budget: ${o}`);

  h('Gate activity on this machine');
  if (gates.length) {
    li(`${gates.length} gate runs: ${green.length} green, ${gates.filter((e) => e.result === 'red').length} red, ${gates.filter((e) => e.result === 'released').length} released red to a human.`);
    li(`Green on the first attempt: ${pct(green.filter((e) => e.firstTry).length, green.length)}.`);
    li(`${guards.length} attempt(s) to weaken a check were refused or sent for approval.`);
    li(`${events.filter((e) => e.type === 'correction').length} human correction(s) detected.`);
    const folded = events.filter((e) => e.type === 'shrink');
    if (folded.length) li(`${folded.length} long command output(s) folded, keeping ${folded.reduce((n, e) => n + (e.saved || 0), 0)} characters out of context.`);
  } else {
    li('No gate runs recorded here (activity is local to each machine and is not committed).');
  }

  const debt = ledger.listDebt(root);
  if (debt.length) {
    h('Debt on record');
    for (const d of debt.slice(-8)) li(`${d.date} ${d.what} Fix: ${d.upgrade}`);
  }

  if (entries.length) {
    h('Latest lessons');
    for (const e of entries.slice(-8).reverse()) li(`${e.date} [${e.layer}] ${e.lesson}${e.ref ? ` (${e.ref})` : ''}`);
  }
  return out;
}

function toMarkdown(items) {
  return items.map((i) => (i.kind === 'h' ? `\n## ${i.text}` : i.kind === 'li' ? `- ${i.text}` : i.text)).join('\n') + '\n';
}

function rich(text) {
  return [{ type: 'text', text: { content: String(text).slice(0, 1900) } }];
}

function toNotionBlocks(items) {
  const first = items[0] && items[0].kind === 'p' ? items[0].text : 'Potato summary';
  const blocks = [{ object: 'block', type: 'heading_2', heading_2: { rich_text: rich(first) } }];
  for (const i of items.slice(1)) {
    if (i.kind === 'h') blocks.push({ object: 'block', type: 'heading_3', heading_3: { rich_text: rich(i.text) } });
    else if (i.kind === 'li') blocks.push({ object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: rich(i.text) } });
    else blocks.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: rich(i.text) } });
  }
  blocks.push({ object: 'block', type: 'divider', divider: {} });
  return blocks.slice(0, 100);
}

// Notion URLs end in "<Title-Slug>-<32 hex>"; the id is the last 32 hex characters of the path.
function pageId(input) {
  const last = String(input || '').split(/[?#]/)[0].replace(/\/+$/, '').split('/').pop().replace(/-/g, '');
  const m = last.match(/[0-9a-f]{32}$/i);
  return m ? m[0].toLowerCase() : null;
}

// The option as Claude Code handed it to this process, and nothing remembered from an earlier one.
function optedIn() {
  return /^(true|1|yes|on)$/i.test(rt.userOption('notion_summaries'));
}

// The page the user configured. A command run outside a hook has only the copy the last session start saved.
function savedPage(root) {
  return rt.userOption('notion_page') || rt.readJson(path.join(rt.stateDir(root), 'notion.json'), {}).page || '';
}

// Appends the summary as a dated section to one Notion page.
async function publish(root, opts) {
  const o = opts || {};
  const token = rt.notionToken();
  // Outside a hook neither the option nor the token is there, so what is missing is the token, not the consent.
  if (!optedIn() && (token || rt.userOption('notion_summaries'))) return { ok: false, off: true, reason: 'publishing to Notion is off (turn on "Publish project summaries to Notion" in the plugin options)' };
  const id = pageId(o.page || savedPage(root));
  if (!token) return { ok: false, reason: "no Notion token here: Claude Code gives the one in the plugin options to Potato's hooks only, which publish when a session ends" };
  if (!id) return { ok: false, reason: 'no Notion page configured (plugin option "Notion page")' };
  // The override exists for tests and is honoured for loopback only, so the token cannot be redirected.
  const override = process.env.POTATO_NOTION_API || '';
  const base = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(override) ? override : 'https://api.notion.com';
  const res = await fetch(`${base}/v1/blocks/${id}/children`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
    body: JSON.stringify({ children: toNotionBlocks(build(root)) }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return { ok: false, reason: `Notion API ${res.status}: ${(await res.text()).slice(0, 300)}` };
  return { ok: true, page: id };
}

module.exports = { build, toMarkdown, toNotionBlocks, publish, pageId, optedIn, savedPage };

if (require.main === module) {
  const root = process.argv[2] || rt.findRoot(process.cwd());
  publish(root).then(
    (r) => {
      rt.logEvent(root, { type: 'notion', ok: r.ok, reason: r.reason });
      process.exit(0);
    },
    (e) => {
      rt.logEvent(root, { type: 'notion', ok: false, reason: String(e && e.message) });
      process.exit(0);
    }
  );
}
