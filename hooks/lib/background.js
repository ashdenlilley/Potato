'use strict';
// Work the session left running when it stopped (`background_tasks` in the Stop input). Claude Code wakes the session
// when a task ends, and that turn has a Stop of its own, so the gate can wait for it.

const shell = require('./shell');

const MINUTE = 60 * 1000;
// How long one task may put the gate off, from the first Stop that saw it. An agent ends by itself; a command may turn
// out to be a server that SERVES does not know.
const LIMIT = { subagent: 60 * MINUTE, teammate: 60 * MINUTE, workflow: 60 * MINUTE, shell: 10 * MINUTE };
// Commands that run until they are stopped. Nothing would wake the session, so waiting would leave its work unchecked.
const SERVES = /\b(dev|start|serve|server|runserver|watch|watchexec|preview|storybook|up|nodemon|vite|uvicorn|gunicorn|flask|rails|air|ngrok)\b|http\.server|\s-w\b|\btail\s+-\w*f/i;

// The running tasks to wait for. `seen` maps a task id to when a Stop first saw it, and is brought up to date.
// Monitors watch, and cloud sessions work elsewhere. shells: false where nobody would restart a turn that ended.
function pending(input, seen, { shells }) {
  const now = Date.now();
  const tasks = (Array.isArray(input.background_tasks) ? input.background_tasks : []).filter(
    (t) => t && Object.hasOwn(LIMIT, t.type) && (t.type !== 'shell' || (shells && !SERVES.test(t.command || '') && !(t.command && shell.readOnly(t.command))))
  );
  const fresh = tasks.some((t) => !seen[t.id]);
  const next = Object.fromEntries(tasks.map((t) => [t.id, seen[t.id] || now]));
  return { seen: next, fresh, tasks: tasks.filter((t) => now - next[t.id] < LIMIT[t.type]) };
}

function describe(tasks) {
  const names = tasks.slice(0, 3).map((t) => `${t.type === 'shell' ? 'command' : t.type === 'subagent' ? 'agent' : t.type} "${String(t.description || t.command || t.id).replace(/\s+/g, ' ').slice(0, 80)}"`);
  const late = tasks.some((t) => t.type === 'shell') ? ' If a command keeps running, they run the next time the agent stops after 10 minutes.' : '';
  return `potato: not checked yet, because work is still running in the background: ${names.join(', ')}${tasks.length > 3 ? ', …' : ''}. The checks run when it has finished.${late}`;
}

module.exports = { pending, describe };
