'use strict';
// On Windows Claude Code has a second shell tool, PowerShell. Everything the guard and the folding do for
// Bash has to hold for it too, or the careful route is refused and the other one is waved through.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, project, hook, start } = require('./helpers');
const shell = require('../hooks/lib/shell');

const pre = (p, command, tool) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name: tool || 'PowerShell', tool_input: { command } });
const decision = (r) => r.json && r.json.hookSpecificOutput && r.json.hookSpecificOutput.permissionDecision;

test('hooks.json sends both shell tools to the guard and to folding', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.match(hooks.PreToolUse[0].matcher, /\bBash\|PowerShell\b/);
  assert.ok(hooks.PostToolUse.some((h) => h.matcher === 'Bash|PowerShell'));
});

test('guard: PowerShell commands get the same answers as Bash ones', () => {
  const p = project({ 'tests/a.test.js': '', 'ruff.toml': 'line-length = 100\n', 'requirements.txt': 'flask\n' });
  start(p);
  assert.equal(decision(pre(p, 'git commit --no-verify -m wip')), 'deny');
  assert.equal(decision(pre(p, '$env:HUSKY = "0"; git push')), 'deny');
  // A here-string is the documented way to pass a commit message; what it says is data.
  assert.equal(pre(p, "git commit -m @'\nDocument the --no-verify flag.\n'@").json, null);
  assert.equal(decision(pre(p, 'Remove-Item -Recurse -Force tests')), 'ask');
  assert.equal(decision(pre(p, 'del tests\\a.test.js')), 'ask');
  assert.equal(pre(p, 'Remove-Item -Recurse dist').json, null);
  assert.equal(decision(pre(p, '"line-length = 200" | Set-Content ruff.toml')), 'ask');
  assert.equal(decision(pre(p, 'Add-Content -Path .\\ruff.toml -Value "ignore = [\'E\']"')), 'ask');
  assert.equal(pre(p, 'Get-Content ruff.toml').json, null);
  assert.equal(decision(pre(p, 'Set-Content -Path requirements.txt -Value "requests"')), 'deny', 'a manifest written from the shell cannot be read first');
  assert.equal(decision(pre(p, 'npm install left-pad')), 'ask');
  assert.equal(pre(p, 'npm test').json, null);

  // Found in review: each of these got through while its Bash equivalent asked.
  assert.equal(decision(pre(p, 'Set-Location tests; Remove-Item a.test.js')), 'ask');
  assert.equal(decision(pre(p, 'sl tests; ri a.test.js')), 'ask');
  assert.equal(decision(pre(p, 'Remove-Item -Path:tests\\a.test.js')), 'ask');
  assert.equal(decision(pre(p, 'Remove-Item -fo ruff.toml')), 'ask', 'an abbreviated switch does not swallow the path');
  assert.equal(decision(pre(p, 'Copy-Item tmp\\ruff.toml .')), 'ask', 'a directory destination names the file inside it');
  assert.equal(decision(pre(p, 'Copy-Item -Destination ruff.toml -Path tmp\\other.toml')), 'ask');
  assert.equal(decision(pre(p, '$d = "C:\\out\\"; "x" | Set-Content ruff.toml')), 'ask', 'PowerShell strings have no backslash escapes');
  assert.equal(decision(pre(p, '"x" |\n  Set-Content `\n  ruff.toml')), 'ask', 'a backtick continues the line');
  assert.equal(decision(pre(p, "[IO.File]::Copy('tmp\\other.toml', 'ruff.toml')")), 'ask');
  assert.equal(decision(pre(p, "[IO.File]::Delete('ruff.toml')")), 'ask');
  // And one that was wrongly refused: the words inside a message are not a command.
  assert.equal(pre(p, "git commit -m @'\nNotes\n$env:HUSKY=0 is how hooks are bypassed; do not.\n'@").json, null);
  assert.equal(pre(p, "cat >> docs.md <<'EOF'\n$env:HUSKY=0\nEOF", 'Bash').json, null);
});

test('shell.writes reads PowerShell cmdlets, aliases, arrays and .NET calls', () => {
  const p = project({ 'a.txt': '', 'b.txt': '', 'sub/c.txt': '' });
  const w = (cmd) => shell.writes(cmd, p.dir, p.dir, { powershell: true }).sort();
  assert.deepEqual(w('"x" | Out-File -FilePath a.txt -Encoding utf8'), ['a.txt']);
  assert.deepEqual(w('Set-Content a.txt "hello > there"'), ['a.txt'], 'a > inside a string is not a redirect');
  assert.deepEqual(w('Remove-Item a.txt, b.txt -Force'), ['a.txt', 'b.txt']);
  assert.deepEqual(w('Move-Item a.txt sub\\d.txt'), ['a.txt', 'sub/d.txt']);
  assert.deepEqual(w('Copy-Item -Path a.txt -Destination sub'), ['sub/a.txt'], 'into a directory: the file it lands as');
  assert.deepEqual(w('Copy-Item -Destination b.txt -Path a.txt'), ['b.txt']);
  assert.deepEqual(w('ri -fo a.txt'), ['a.txt']);
  assert.deepEqual(w("[IO.File]::Move('a.txt', 'sub\\e.txt')"), ['a.txt', 'sub/e.txt']);
  assert.deepEqual(w("[System.IO.File]::WriteAllText('b.txt', 'x')"), ['b.txt']);
  assert.deepEqual(w('Set-Location sub; "x" > c.txt'), ['sub/c.txt']);
  assert.deepEqual(w("@'\nSet-Content a.txt\n'@ | Write-Output"), [], 'a here-string body is data');
  assert.deepEqual(w('Get-ChildItem . | Select-Object Name'), []);
});

test('folding applies to long successful PowerShell output', () => {
  const p = project();
  start(p);
  const long = Array.from({ length: 900 }, (_, i) => `line ${i} of the output`).join('\n');
  const r = hook(p, 'potato-shrink.js', {
    hook_event_name: 'PostToolUse',
    tool_name: 'PowerShell',
    tool_use_id: 't1',
    tool_input: { command: 'Get-ChildItem -Recurse' },
    tool_response: { stdout: long, stderr: '', interrupted: false, isImage: false },
  });
  const out = r.json.hookSpecificOutput.updatedToolOutput;
  assert.ok(out.stdout.length < long.length / 2);
  assert.match(out.stdout, /potato folded \d+ lines/);
});

test('guard: the skip markers that were missing are refused (Go, pytest calls, xfail)', () => {
  const p = project();
  start(p);
  const write = (file, content) => hook(p, 'potato-guard.js', { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(p.dir, file), content } });
  assert.equal(decision(write('pkg/a_test.go', 'func TestA(t *testing.T) {\n\tt.Skip("later")\n}\n')), 'deny');
  assert.equal(decision(write('tests/test_a.py', 'import pytest\n\ndef test_a():\n    pytest.skip("later")\n')), 'deny');
  assert.equal(decision(write('tests/test_b.py', 'import pytest\n\n@pytest.mark.xfail\ndef test_b():\n    assert f() == 1\n')), 'deny');
  assert.equal(write('pkg/b_test.go', 'func TestB(t *testing.T) {\n\tif got := f(); got != 1 {\n\t\tt.Errorf("got %d", got)\n\t}\n}\n').json, null);
  // Other spellings of a skip in a test file.
  assert.equal(decision(write('pkg/c_test.go', 'func helper(tb testing.TB) {\n\ttb.Skip("later")\n}\n')), 'deny');
  assert.equal(decision(write('pkg/d_test.go', 'func (s *Suite) TestD() {\n\ts.T().Skip("later")\n}\n')), 'deny');
  assert.equal(decision(write('tests/test_c.py', 'import unittest\n\ndef test_c():\n    raise unittest.SkipTest("later")\n')), 'deny');
  // The same words outside a test file are ordinary code (found in review: these were refused).
  assert.equal(write('pkg/parser.go', 'func (p *Parser) next() {\n\tt.Skip(2)\n\tb.Skip(4)\n}\n').json, null);
  assert.equal(write('src/runner.py', 'def run(result, reason):\n    result.skipTest(reason)\n').json, null);
});
