import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { permissionChoice } from './permissions.mjs';
import { answersFrom, giveAnswers, pendingQuestion, postQuestion, promptOf, takeAnswer, waitingWatch } from './questions.mjs';

const COLOUR = { question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Blue', description: 'Matches the header.' }, { label: 'Green', description: 'Stands out more.', preview: '<b>green</b>' }] };
const SIZES = { question: 'Which sizes?', header: 'Sizes', multiSelect: true, options: [{ label: 'Small', description: '' }, { label: 'Large', description: '' }, { label: 'Huge', description: '' }] };

const within = async (work) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'questions-test-'));
  try {
    return await work(path.join(home, 'questions'), home);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
};
const until = async (check) => {
  for (const end = Date.now() + 5000; Date.now() < end;) {
    const found = await check();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('timed out');
};

test('a question shows on the board with every part, its choices and their notes, in the place of a prompt read off the screen', () => {
  assert.deepEqual(promptOf({ id: '7-00', questions: [COLOUR, SIZES] }), {
    signature: '7-00',
    question: 'Which colour?',
    parts: [
      { heading: 'Colour', question: 'Which colour?', multi: false, options: [{ label: 'Blue', note: 'Matches the header.', preview: '' }, { label: 'Green', note: 'Stands out more.', preview: '<b>green</b>' }] },
      { heading: 'Sizes', question: 'Which sizes?', multi: true, options: [{ label: 'Small', note: '', preview: '' }, { label: 'Large', note: '', preview: '' }, { label: 'Huge', note: '', preview: '' }] },
    ],
  });
});

test("answers read as Claude Code's own: the choices' labels, joined by commas, with the user's own words last and as typed", () => {
  assert.deepEqual(answersFrom([COLOUR, SIZES], [{ picked: [], text: ' teal\n- and white ' }, { picked: [2, 1], text: '12px' }]), {
    'Which colour?': 'teal\n- and white',
    'Which sizes?': 'Large, Huge, 12px',
  });
});

test('an answer is refused when a part has none, has a choice it lacks, or has two where it takes one', () => {
  const refused = (given, message) => assert.throws(() => answersFrom([COLOUR, SIZES], given), { status: 400, message });
  refused([{ picked: [0] }], /every part/);
  refused([{ picked: [0] }, { picked: [], text: ' ' }], /Answer "Which sizes\?" first/);
  refused([{ picked: [2] }, { picked: [0] }], /no such choice/);
  refused([{ picked: [0] }, { picked: [1, 1] }], /no such choice/);
  refused([{ picked: [0, 1] }, { picked: [0] }], /takes one answer/);
  refused([{ picked: [0], text: 'teal' }, { picked: [0] }], /takes one answer/);
  refused([{ picked: [], text: 'x'.repeat(100_001) }, { picked: [0] }], /over 100,000 characters/);
});

test('a waiting question is found by the Claude Code process that asked it, readable only by the user', () => within(async (dir) => {
  const id = await postQuestion(dir, { claude: 41, questions: [COLOUR] });
  await postQuestion(dir, { claude: 4, questions: [SIZES] });
  assert.equal((await pendingQuestion(dir, 41)).id, id);
  assert.equal(await pendingQuestion(dir, 5), null);
  assert.equal(await pendingQuestion(dir, 41, (q) => Boolean(q.permission)), null);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.equal((await stat(path.join(dir, `${id}.json`))).mode & 0o777, 0o600);
}));

test('a question whose hook was killed is dropped, since nothing would take its answer', () => within(async (dir) => {
  const ended = spawn(process.execPath, ['-e', '']);
  await new Promise((resolve) => ended.on('exit', resolve));
  await postQuestion(dir, { claude: 41, hook: ended.pid, questions: [COLOUR] });
  assert.equal(await pendingQuestion(dir, 41), null);
  assert.deepEqual(await readdir(dir), []);
}));

test('an answer counts only once the hook has taken it; one nobody takes is withdrawn', () => within(async (dir) => {
  const id = await postQuestion(dir, { claude: 41, questions: [COLOUR] });
  assert.equal(await takeAnswer(dir, id), null);
  const given = giveAnswers(dir, id, { 'Which colour?': 'Blue' });
  assert.deepEqual(await until(() => takeAnswer(dir, id)), { 'Which colour?': 'Blue' });
  assert.equal(await given, true);
  assert.deepEqual(await readdir(dir), []);

  const ignored = await postQuestion(dir, { claude: 41, questions: [COLOUR] });
  assert.equal(await giveAnswers(dir, ignored, { 'Which colour?': 'Blue' }, { waitMs: 120 }), false);
  assert.equal(await takeAnswer(dir, ignored), null);
}));

test('an answer to a question that has gone, or to a made-up one, writes nothing', () => within(async (dir) => {
  await mkdir(dir);
  assert.equal(await giveAnswers(dir, '41-0123456789abcdef', {}), false);
  assert.equal(await giveAnswers(dir, '../41-0123456789abcdef', {}), false);
  assert.deepEqual(await readdir(dir), []);
}));

test("a session waits on one question until its status changes, even if it's already waiting on the next", () => {
  const asked = { status: 'waiting', statusUpdatedAt: 100 };
  const answered = waitingWatch(0);
  assert.deepEqual([answered(null, 10), answered(asked, 20), answered(asked, 99_999), answered({ status: 'busy', statusUpdatedAt: 200 }, 100_000)], [true, true, true, false]);
  const next = waitingWatch(0);
  assert.deepEqual([next(asked, 20), next({ status: 'waiting', statusUpdatedAt: 300 }, 40)], [true, false]);
  const never = waitingWatch(0);
  assert.deepEqual([never({ status: 'busy' }, 9000), never({ status: 'busy' }, 10_000)], [true, false]);
});

// The hook as Claude Code runs it, for a session whose status `status()` sets.
// This test stands in for Claude Code's process.
const QUESTIONS = { tool_name: 'AskUserQuestion', tool_input: { questions: [COLOUR, SIZES], metadata: { a: 1 } } };
const COMMAND = { tool_name: 'Bash', tool_input: { command: 'rm -rf "$d"', description: 'Clear it' }, permission_suggestions: [] };
async function hook(dir, home, { env = {}, kind = 'interactive', request = QUESTIONS } = {}) {
  await mkdir(path.join(home, 'sessions'), { recursive: true });
  const status = (value, at) => writeFile(path.join(home, 'sessions', `${process.pid}.json`), JSON.stringify({ kind, status: value, statusUpdatedAt: at }));
  await status('waiting', 1);
  const child = spawn(process.execPath, [fileURLToPath(new URL('question-hook.mjs', import.meta.url))], {
    env: { ...process.env, CLAUDE_PID: String(process.pid), CLAUDE_CONFIG_DIR: home, HC_TERMINAL_ID: 't7', OVERLORD_QUESTIONS_DIR: dir, ...env },
  });
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  const ended = new Promise((resolve) => child.on('exit', (code) => resolve({ code, out })));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', ...request }));
  return { child, status, ended };
}

test("the hook gives Claude Code the board's answer, with the question as it was asked", () => within(async (dir, home) => {
  const { ended } = await hook(dir, home);
  const asked = await until(() => pendingQuestion(dir, process.pid));
  const answers = { 'Which colour?': 'teal', 'Which sizes?': 'Small' };
  assert.equal(await giveAnswers(dir, asked.id, answers), true);
  const { code, out } = await ended;
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: { questions: [COLOUR, SIZES], metadata: { a: 1 }, answers } } } });
  assert.deepEqual(await readdir(dir), []);
}));

test("the hook gives Claude Code the board's answer to a permission prompt, with the command left as it was", () => within(async (dir, home) => {
  const { ended } = await hook(dir, home, { request: COMMAND });
  const { id, permission } = await until(() => pendingQuestion(dir, process.pid));
  assert.deepEqual(permission, { tool: 'Bash', input: COMMAND.tool_input, suggestions: [] });
  assert.equal(await giveAnswers(dir, id, permissionChoice(permission, 1).decision), true);
  assert.deepEqual(JSON.parse((await ended).out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  assert.deepEqual(await readdir(dir), []);
}));

test('the hook ends without a word once the question is answered in the tab, or when Claude Code stops it', () => within(async (dir, home) => {
  const inTab = await hook(dir, home);
  await until(() => pendingQuestion(dir, process.pid));
  await inTab.status('busy', 2);
  assert.deepEqual(await inTab.ended, { code: 0, out: '' });
  const stopped = await hook(dir, home);
  await until(() => pendingQuestion(dir, process.pid));
  stopped.child.kill('SIGTERM');
  assert.deepEqual(await stopped.ended, { code: 0, out: '' });
  assert.deepEqual(await readdir(dir), []);
}));

test("the hook does nothing where the board can't show the question, for a subagent's permission prompt, which the tab shows only once the hook ends, or when it can't keep it", () => within(async (dir, home) => {
  for (const options of [{ env: { HC_TERMINAL_ID: '' } }, { kind: 'headless' }, { request: { ...COMMAND, agent_id: 'a1' } }, { kind: 'headless', request: COMMAND }]) {
    assert.deepEqual(await (await hook(dir, home, options)).ended, { code: 0, out: '' });
  }
  await assert.rejects(readdir(dir), { code: 'ENOENT' });
  const locked = path.join(home, 'locked');
  await mkdir(locked);
  await chmod(locked, 0o500);
  assert.deepEqual(await (await hook(path.join(locked, 'questions'), home)).ended, { code: 0, out: '' });
}));
