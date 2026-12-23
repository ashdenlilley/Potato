'use strict';
// The indestructible loop runs sessions with no permission prompts, so an agent may not start it from its shell.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { ROOT, project, hook, start, config } = require('./helpers');

const CLI = path.join(ROOT, 'cli', 'potato.js').replace(/\\/g, '/');
const pre = (p, command, tool = 'Bash') => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } }).json;
const out = (json) => (json && json.hookSpecificOutput) || {};

test('the guard refuses to let the agent start the unattended loop, however it is written', () => {
  const p = project();
  start(p);
  const first = out(pre(p, `node ${CLI} loop run --max-cost 5`));
  assert.equal(first.permissionDecision, 'deny');
  assert.match(first.permissionDecisionReason, /only a person[\s\S]*\/potato loop-indestructible --max-cost/);
  const bash = [
    `node "${CLI}" loop run --max-cost 5 --goal "tidy up"`,
    `node '${CLI}' --max-cost 5 loop --goal "x y" run`,
    `POTATO_MODE=gate CLAUDE_CODE_ENTRYPOINT=cli node "${CLI}" loop run`,
    `cd "${path.dirname(CLI)}" && node potato.js loop run --max-cost 5`,
    `cd ${path.dirname(CLI)} && node ./potato loop run`,
    `sh -c 'node ${CLI} loop run --max-cost 5'`,
    `bash -lc "node \\"${CLI}\\" loop run --max-cost 5"`,
    `eval "node ${CLI} loop run"`,
    `nohup node "${CLI}" loop run --max-cost 5 > /tmp/l.log 2>&1 &`,
    `(node "${CLI}" loop run&)`,
    `tmux new -d "node ${CLI} loop run --max-cost 5"`,
    `CLI="${CLI}"; node "$CLI" loop run`,
    `ARGS="loop run --max-cost 5"\nnode ${CLI} \${ARGS}`,
    `node ${path.dirname(CLI)}/pot*.js loop run`,
    `node ${CLI} \\\n  loop run`,
    `node ${CLI} "loop" 'run'`,
    `echo "node ${CLI} loop run" | sh`,
    `bash <<'EOF'\nnode ${CLI} loop run\nEOF`,
    `python3 -c "import os; os.system('node ${CLI} loop run')"`,
    `echo "$(node ${CLI} loop run --max-cost 5)"`,
    'potato loop run --max-cost 5',
  ];
  const missed = bash.filter((c) => out(pre(p, c)).permissionDecision !== 'deny');
  assert.deepEqual(missed, []);
  const win = 'C:\\Users\\me\\.claude\\plugins\\potato\\cli\\potato.js';
  const ps = [
    `node "${win}" loop run --max-cost 5`,
    `& node.exe '${win}' loop run`,
    `$env:POTATO_MODE = "gate"; node ${win} loop run`,
    `$cli = "${win}"; node $cli loop run`,
    `Start-Process node -ArgumentList "${win}","loop","run"`,
    `powershell -Command "node ${win} loop run"`,
    `cmd /c "node ${win} loop run"`,
    `Set-Location ${path.win32.dirname(win)}; node potato.js loop run`,
  ];
  assert.deepEqual(ps.filter((c) => out(pre(p, c, 'PowerShell')).permissionDecision !== 'deny'), []);
  assert.equal(out(pre(p, `node ${CLI} loop run`, 'Monitor')).permissionDecision, 'deny');
});

test('stopping the loop, asking where it is and writing about it stay open', () => {
  const p = project();
  start(p);
  const fine = [
    `node "${CLI}" loop stop`,
    `node "${CLI}" loop status`,
    `cd /tmp && node ${CLI} loop`,
    `node "${CLI}" debt add --what "loop run is not documented" --upgrade "soon"`,
    'git commit -m "Say that potato.js loop run needs a cap"',
    `npm test && git commit -m "Document node cli/potato.js loop run"`,
    `git commit -m "$(cat <<'EOF'\nRefuse it\n\nnode cli/potato.js loop run is for people.\nEOF\n)"`,
    `cat > notes.md <<'EOF'\nnode ${CLI} loop run\nEOF`,
    'rg "potato.js loop run" docs | head',
    'node --test tests/loop.test.js',
    'for i in 1 2; do npm run loop; done',
  ];
  assert.deepEqual(fine.filter((c) => pre(p, c) !== null), []);
  assert.equal(pre(p, `node ${CLI} loop status`, 'Monitor'), null);
});

test('it is refused in advise and strict too, and only off lets it through', () => {
  for (const mode of ['advise', 'strict', 'off']) {
    const p = project();
    config(p, { mode });
    start(p);
    for (const tool of ['Bash', 'PowerShell', 'Monitor'])
      assert.equal(out(pre(p, `node "${CLI}" loop run --max-cost 5`, tool)).permissionDecision, mode === 'off' ? undefined : 'deny', `${mode} ${tool}`);
  }
});
