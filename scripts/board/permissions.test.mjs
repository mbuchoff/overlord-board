import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerable, permissionChoice, permissionPrompt } from './permissions.mjs';

const asked = (tool, input, suggestions) => ({ id: '7-00', permission: { tool, input, suggestions } });

test('a permission prompt shows the whole command, however long, with its indentation, and the choices Yes and No', () => {
  const command = ["python3 - <<'E'", ...Array.from({ length: 200 }, (_, i) => `    print(${i})`), 'E'].join('\n');
  assert.deepEqual(permissionPrompt(asked('Bash', { command, description: 'Count' })), {
    signature: '7-00',
    question: 'Bash command · 202 lines\nCount',
    request: command,
    options: [{ n: 1, label: 'Yes', note: '', typed: false }, { n: 2, label: 'No', note: '', typed: false }],
    multi: false,
  });
});

test('anything else a command runs with is shown beside it, so nothing is approved unseen', () => {
  const { question, request } = permissionPrompt(asked('Bash', { command: 'ls', dangerouslyDisableSandbox: true }));
  assert.deepEqual([question, request], ['Bash command\ndangerouslyDisableSandbox: true', 'ls']);
});

test("another tool's prompt shows its name and every part of its input", () => {
  const { question, request } = permissionPrompt(asked('Edit', { file_path: '/a/b.md', old_string: 'one\n  two', replace_all: false }));
  assert.deepEqual([question, request], ['Edit · 5 lines', 'file_path: /a/b.md\nold_string:\none\n  two\nreplace_all: false']);
});

test('an input too long for the page is cut short, and says by how much', () => {
  assert.match(permissionPrompt(asked('Write', { content: 'x'.repeat(30_000) })).request, /x\n… 10,009 more characters, not shown here$/);
});

test('each rule Claude Code suggests is a choice that says what it allows and for how long; one the board does not know is left out', () => {
  const rule = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' };
  const folder = { type: 'addDirectories', directories: ['/tmp/x'], destination: 'session' };
  const mode = { type: 'setMode', mode: 'acceptEdits', destination: 'session' };
  const permission = asked('Bash', { command: 'npm test' }, [rule, { type: 'setMode', mode: 'bypassPermissions', destination: 'session' }, folder, mode]).permission;
  assert.deepEqual(permissionPrompt({ id: '7-00', permission }).options.map((o) => `${o.n}. ${o.label}`), [
    '1. Yes',
    "2. Yes, and don't ask again for Bash(npm test:*) in this project",
    '3. Yes, and always allow access to /tmp/x for this session',
    '4. Yes, and accept edits without asking for this session',
    '5. No',
  ]);
  assert.deepEqual(permissionChoice(permission, 3).decision, { behavior: 'allow', updatedPermissions: [folder] });
});

test('No stops the agent, as it does in the tab, and a choice the prompt lacks is refused', () => {
  const { permission } = asked('Bash', { command: 'ls' });
  assert.deepEqual(permissionChoice(permission, 2).decision, { behavior: 'deny', message: 'The user said no.', interrupt: true });
  for (const n of [0, 3, '1', undefined]) assert.throws(() => permissionChoice(permission, n), { status: 400, message: /no choice/ });
});

test("a subagent's prompt and a plan's are left to the tab", () => {
  assert.deepEqual([{ tool_name: 'Bash' }, { tool_name: 'Bash', agent_id: 'a1' }, { tool_name: 'ExitPlanMode' }, {}].map(answerable), [true, false, false, false]);
});
