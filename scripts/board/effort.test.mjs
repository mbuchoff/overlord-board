// Tests for effort.mjs and web/src/effort.js: the effort level the page shows for a
// Claude agent, and changing it.
// Run: node --test effort.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effortOf, LEVELS, lockedEffort, startedAt, typeUnnoticed } from './effort.mjs';
import { effortStore, LEVELS as SHOWN, nextLevel } from './web/src/effort.js';

const reply = (effort, extra = {}) => JSON.stringify({ type: 'assistant', effort, message: { content: [] }, ...extra });
const typed = (text) => JSON.stringify({ type: 'user', message: { content: `<local-command-stdout>${text}</local-command-stdout>` } });
const transcript = (...lines) => lines.join('\n');

test("an agent's effort is the level of its last reply", () => {
  assert.equal(effortOf(transcript(reply('medium'), reply('xhigh'))), 'xhigh');
});

test('an /effort typed after the last reply shows its new level before the agent answers again', () => {
  const tail = transcript(reply('medium'), typed('Set effort level to max (this session only): Maximum capability'));
  assert.equal(effortOf(tail), 'max');
  assert.equal(effortOf(transcript(reply('xhigh'), typed('Set effort level to medium (saved as your default for new sessions): Balanced'))), 'medium');
});

test('a reply after an /effort shows the level that reply used', () => {
  assert.equal(effortOf(transcript(typed('Set effort level to max (this session only): …'), reply('high'))), 'high');
});

test('an /effort that Claude Code refused, or that named no level it knows, leaves the level as it was', () => {
  const refused = transcript(reply('medium'), typed('CLAUDE_CODE_EFFORT_LEVEL=medium overrides this session — clear it and xhigh takes over'));
  assert.equal(effortOf(refused), 'medium');
  assert.equal(effortOf(transcript(reply('medium'), typed('Unknown option: hxhigh. Options: low, medium, high, xhigh, max'))), 'medium');
});

test("a subagent's replies don't count as the agent's own effort", () => {
  assert.equal(effortOf(transcript(reply('max'), reply('low', { isSidechain: true }))), 'max');
});

test("a conversation that hasn't answered or had its effort set has no level to show", () => {
  assert.equal(effortOf(transcript(JSON.stringify({ type: 'user', message: { content: 'hello' } }))), null);
  assert.equal(effortOf('{"type":"assistant","effort":"hi'), null);
});

test('an agent started with CLAUDE_CODE_EFFORT_LEVEL in its environment is locked at that level', () => {
  const command = 'claude --name worker --effort medium do the task';
  assert.equal(lockedEffort(`${command} PATH=/usr/bin CLAUDE_CODE_EFFORT_LEVEL=medium HOME=/Users/a`, command), 'medium');
});

test("a task that only mentions CLAUDE_CODE_EFFORT_LEVEL doesn't lock the agent", () => {
  const command = 'claude --name probe explain CLAUDE_CODE_EFFORT_LEVEL=high to me';
  assert.equal(lockedEffort(`${command} PATH=/usr/bin HOME=/Users/a`, command), null);
});

test('the level an agent started at comes from its --effort option', () => {
  assert.equal(startedAt(['claude', '--resume', 'abc', '--dangerously-skip-permissions', '--effort', 'max']), 'max');
  assert.equal(startedAt(['claude', '--name', 'x']), null);
  assert.equal(startedAt(undefined), null);
});

const at = (second) => new Date(Date.UTC(2026, 11, 26, 9, 0, second));
const asked = (second) => JSON.stringify({ type: 'user', timestamp: at(second), message: { content: 'do the task' } });
const toolResult = (second) => JSON.stringify({ type: 'user', timestamp: at(second), message: { content: [{ type: 'tool_result', content: 'ok' }] } });

test("a level picked while the agent works shows at once, though its turn goes on at the old level and its transcript doesn't say", () => {
  const picked = { level: 'max', at: at(20).getTime() };
  const working = [asked(10), reply('low', { timestamp: at(15) })];
  assert.equal(effortOf(transcript(...working), picked), 'max');
  assert.equal(effortOf(transcript(...working, toolResult(25), reply('low', { timestamp: at(30) })), picked), 'max');
});

test('after a pick while it worked, the next turn, or a later /effort in its tab, says the level again', () => {
  const picked = { level: 'max', at: at(20).getTime() };
  const before = [asked(10), reply('low', { timestamp: at(15) })];
  assert.equal(effortOf(transcript(...before, asked(40), reply('high', { timestamp: at(41) })), picked), 'high');
  const later = JSON.stringify({ type: 'user', timestamp: at(50), message: { content: '<local-command-stdout>Set effort level to medium (saved as your default for new sessions)</local-command-stdout>' } });
  assert.equal(effortOf(transcript(...before, later), picked), 'medium');
});

// What typing an /effort does, in order, on an agent at turn 7 that the user last read at turn `seen`.
async function typedOn({ seen, state = 'done', takesTurn = false, fails = false }) {
  const did = [];
  const agent = { turn: 7, status: { state }, labels: seen == null ? {} : { 'herdr.seen': String(seen) } };
  await typeUnnoticed(agent, {
    type: async () => {
      did.push('typed');
      if (fails) throw new Error('no such terminal');
    },
    markRead: async (turn) => did.push(`read ${turn}`),
    tookTurn: async () => takesTurn,
  }).catch((e) => did.push(e.message));
  return did;
}

test("an /effort that Herdr counts as a turn doesn't turn an answer the user has read into a new one", async () => {
  assert.deepEqual(await typedOn({ seen: 7, takesTurn: true }), ['read 8', 'typed']);
});

test("after an /effort that made no turn, or wasn't typed, the agent's next answer still shows as new", async () => {
  assert.deepEqual(await typedOn({ seen: 7 }), ['read 8', 'typed', 'read 7']);
  assert.deepEqual(await typedOn({ seen: 7, fails: true }), ['read 8', 'typed', 'read 7', 'no such terminal']);
});

test("an /effort doesn't mark an answer read that the user hasn't seen, or one still being written", async () => {
  assert.deepEqual(await typedOn({ seen: 6, takesTurn: true }), ['typed']);
  assert.deepEqual(await typedOn({ seen: null, takesTurn: true }), ['typed']);
  assert.deepEqual(await typedOn({ seen: 7, state: 'working' }), ['typed']);
});

test('the page offers the same levels as the server takes', () => {
  assert.deepEqual(SHOWN, LEVELS);
});

test('each click on the effort button goes one level up, and from the top back to the lowest', () => {
  assert.deepEqual(LEVELS.map(nextLevel), ['medium', 'high', 'xhigh', 'max', 'low']);
  assert.equal(nextLevel(null), 'low');
});

// A store on a pretend board: `typed` is what was sent to it, `answer` what a send does.
function pretend(t, effort = 'medium') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const board = { effort, locked: null, typed: [], answer: async () => {} };
  board.store = effortStore({
    read: async () => ({ effort: board.effort, locked: board.locked }),
    send: async (address, level) => {
      board.typed.push(`${address} ${level}`);
      await board.answer();
      board.effort = level;
    },
  });
  return board;
}

test('clicking through several levels shows each one but changes the agent only once, to the last, after a pause', async (t) => {
  const board = pretend(t);
  const { store } = board;
  await store.load('t1');
  store.pick('t1', 'high', { wait: 1000 });
  t.mock.timers.tick(900);
  store.pick('t1', 'xhigh', { wait: 1000 });
  assert.equal(store.get('t1').effort, 'xhigh');
  t.mock.timers.tick(900);
  assert.deepEqual(board.typed, []);
  t.mock.timers.tick(100);
  await store.flush('t1');
  assert.deepEqual(board.typed, ['t1 xhigh']);
});

test('clicking all the way round to the level it has changes nothing', async (t) => {
  const board = pretend(t);
  await board.store.load('t1');
  for (const level of ['high', 'xhigh', 'max', 'low', 'medium']) board.store.pick('t1', level, { wait: 1000 });
  await board.store.flush('t1');
  t.mock.timers.tick(5000);
  assert.deepEqual(board.typed, []);
});

test('a message sent before the pause is over waits until the new level is in', async (t) => {
  const board = pretend(t);
  let finish;
  board.answer = () => new Promise((resolve) => { finish = resolve; });
  await board.store.load('t1');
  board.store.pick('t1', 'max', { wait: 1000 });
  let sent = false;
  const message = board.store.flush('t1').then(() => { sent = true; });
  assert.deepEqual(board.typed, ['t1 max']);
  await Promise.resolve();
  assert.equal(sent, false);
  finish();
  await message;
  assert.equal(sent, true);
  t.mock.timers.tick(1000);
  assert.deepEqual(board.typed, ['t1 max']);
});

test("a level the board refuses goes back to the one the agent has, and doesn't hold back the message", async (t) => {
  const board = pretend(t);
  board.answer = async () => { throw new Error("It's waiting on a question in its tab."); };
  await board.store.load('t1');
  board.store.pick('t1', 'max', { wait: 1000 });
  await board.store.flush('t1');
  assert.equal(board.store.get('t1').effort, 'medium');
  assert.match(board.store.get('t1').error, /question/);
});

test("reading the agent's level again doesn't undo a pick that's still on its way", async (t) => {
  const board = pretend(t);
  await board.store.load('t1');
  board.store.pick('t1', 'max', { wait: 1000 });
  await board.store.load('t1');
  assert.equal(board.store.get('t1').effort, 'max');
});
