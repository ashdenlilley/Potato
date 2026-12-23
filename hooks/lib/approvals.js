'use strict';
// Suppressions a person approved at the guard's question, for this session. A hook is not told the answer. But the
// edit runs only after a yes, so a finished call (PostToolUse) with the id of the one asked about is that yes.

const fs = require('fs');
const path = require('path');
const rt = require('./runtime');
const loop = require('./loop');

// Where a hook's "ask" reaches a person, as documented and as seen on Claude Code 2.1.356. dontAsk refuses instead,
// bypassPermissions promises no prompts, and `claude -p` and SDK hosts (any entry point but "cli") may answer with a
// program. Whatever is not known here is refused, so a question can never turn into a yes that nobody gave.
const ASKS = ['default', 'acceptEdits', 'auto'];

function personAnswers(input, root) {
  const sid = input.session_id || 'none';
  return (
    ASKS.includes(input.permission_mode) &&
    process.env.CLAUDE_CODE_ENTRYPOINT === 'cli' &&
    !!input.tool_use_id &&
    !process.env.POTATO_LOOP &&
    ![root, rt.homeRoot(root)].some((r) => loop.owns(loop.load(r), sid))
  );
}

const file = (root, sid) => rt.sidecar(root, sid, 'asked');

// Appended, never rewritten: hooks of parallel calls run at the same time.
function append(root, sid, row) {
  fs.mkdirSync(path.dirname(file(root, sid)), { recursive: true });
  fs.appendFileSync(file(root, sid), JSON.stringify(row) + '\n');
}

function rows(root, sid) {
  try {
    return fs
      .readFileSync(file(root, sid), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return []; // nothing was asked, or it cannot be read: then nothing is approved
  }
}

const ask = (root, sid, id, marks) => append(root, sid, { id, marks });

// What the finished call `id` was approved for, or null if nothing was asked about it.
function approve(root, sid, id) {
  const all = id ? rows(root, sid).filter((r) => r.id === id) : [];
  if (!all.length || all.some((r) => r.yes)) return null;
  append(root, sid, { id, yes: true });
  return all[all.length - 1].marks;
}

// [[mark, ...], ...]: one list for each approved call.
function given(root, sid) {
  const all = rows(root, sid);
  return all.filter((r) => r.yes).map((y) => all.filter((r) => r.id === y.id && r.marks).pop().marks);
}

module.exports = { personAnswers, ask, approve, given };
