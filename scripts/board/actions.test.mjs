// Tests for actions.mjs: what the Overlord Board page may ask the server to change.
// Run: node --test actions.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionArgs, closeArgs, closeItems, confirmClose, effortArgs, fromBoardPage, jobChat, messageArgs, seenArgs } from './actions.mjs';

const board = {
  fleets: [
    { name: 'robot overlord', overlord: true, snooze: null, agents: [{ address: 't0', app: 'claude-code' }] },
    { name: 'plan - potting bench layout', snooze: null, agents: [{ address: 't1' }] },
    { name: 'garden-24 - seed catalog', snooze: null, agents: [{ address: 't2', app: 'claude-code' }, { address: 't3', app: 'codex' }] },
    { name: 'plan - spring planting', snooze: { until: null, name: 'plan - spring planting' }, agents: [{ address: 't4' }] },
  ],
  elsewhere: [{ address: 'other-mac/t9' }],
};

test('snoozing a fleet from the page snoozes the fleet of the lead it names, for a span, until a local time, or until woken', () => {
  assert.deepEqual(actionArgs('snooze', { address: 't1', for: '3h' }, board), ['snooze', 't1', '--for', '3h']);
  assert.deepEqual(actionArgs('snooze', { address: 't3', until: '2026-12-17T09:00' }, board), ['snooze', 't3', '--until', '2026-12-17 09:00']);
  assert.deepEqual(actionArgs('snooze', { address: 't1', indefinitely: true }, board), ['snooze', 't1', '--indefinitely']);
});

test('waking a snoozed fleet from the page wakes it', () => {
  assert.deepEqual(actionArgs('wake', { address: 't4' }, board), ['wake', 't4']);
});

test('the page can snooze only a fleet on the board, never an agent outside any tab', () => {
  for (const address of ['other-mac/t9', 't99', undefined]) {
    assert.throws(() => actionArgs('snooze', { address, for: '1h' }, board), /not one of your fleets/);
  }
});

test("the page can't snooze, wake or move the overlord's own fleet", () => {
  assert.throws(() => actionArgs('snooze', { address: 't0', for: '1h' }, board), /overlord's own/);
  assert.throws(() => actionArgs('wake', { address: 't0' }, board), /overlord's own/);
  assert.throws(() => actionArgs('place', { address: 't0', at: 1 }, board), /overlord's own/);
});

test('waking a fleet that is not snoozed is refused', () => {
  assert.throws(() => actionArgs('wake', { address: 't1' }, board), /isn't snoozed/);
});

test('marking a fleet urgent from the page, or taking the mark off, does so for the fleet of the lead it names', () => {
  assert.deepEqual(actionArgs('urgent', { address: 't3', urgent: true }, board), ['urgent', 't3']);
  assert.deepEqual(actionArgs('urgent', { address: 't4', urgent: false }, board), ['urgent', 't4', '--off']);
});

test("the page can't mark the overlord's own fleet urgent, nor send a mark that is neither on nor off", () => {
  assert.throws(() => actionArgs('urgent', { address: 't0', urgent: true }, board), /overlord's own/);
  for (const urgent of [undefined, 'false', 0]) {
    assert.throws(() => actionArgs('urgent', { address: 't1', urgent }, board), /urgent or not/);
  }
});

test('a snooze without a wake time the board can read is refused, so nothing else reaches the command', () => {
  for (const body of [{}, { for: 'tomorrow' }, { for: '3h --indefinitely' }, { until: '12/17' }, { until: '2026-12-17 9am' }]) {
    assert.throws(() => actionArgs('snooze', { address: 't1', ...body }, board), /when to wake/);
  }
});

test('only the board page itself, on this Mac, may ask for a change', () => {
  assert.equal(fromBoardPage('http://127.0.0.1:8790', 8790), true);
  assert.equal(fromBoardPage('http://localhost:8790', 8790), true);
  assert.equal(fromBoardPage('http://127.0.0.1:8791', 8790), false);
  assert.equal(fromBoardPage('https://example.com', 8790), false);
  assert.equal(fromBoardPage(undefined, 8790), false);
});

test("a message from the page goes to the overlord's own lead, marked as coming from the board", () => {
  assert.deepEqual(messageArgs({ text: '  snooze garden-18 until Monday  ' }, board), ['send', 't0', '--', '[Overlord Board] snooze garden-18 until Monday']);
});

test('an empty message, or one over 100,000 characters, is refused', () => {
  for (const text of ['', '   ', undefined, 42, 'x'.repeat(100_001)]) {
    assert.throws(() => messageArgs({ text }, board), /message/);
  }
});

test('a pasted command output thousands of characters long goes to the agent whole', () => {
  const output = Array.from({ length: 40 }, (_, i) => `row ${i}: ${'basil seedling tray '.repeat(8).trim()}`).join('\n');
  assert.ok(output.length > 5000);
  assert.deepEqual(messageArgs({ address: 't3', text: output }, board), ['send', 't3', '--', output]);
});

test('with no overlord fleet on the board, a message has nowhere to go and is refused', () => {
  assert.throws(() => messageArgs({ text: 'hello' }, { fleets: board.fleets.slice(1) }), /overlord isn't/);
});

test('moving a fleet from the page puts the fleet of the lead it names at the priority asked for', () => {
  assert.deepEqual(actionArgs('place', { address: 't3', at: 1 }, board), ['place', 't3', '--at', '1']);
  assert.deepEqual(actionArgs('place', { address: 't1', at: 3 }, board), ['place', 't1', '--at', '3']);
});

test("a move to a priority the board doesn't have is refused", () => {
  for (const at of [0, 4, 1.5, '2', undefined]) {
    assert.throws(() => actionArgs('place', { address: 't1', at }, board), /priority/);
  }
});

test('a message that starts with a dash, such as a list, reaches the agent as written instead of being read as an option', () => {
  const args = messageArgs({ address: 't3', text: '- first\n- second' }, board);
  assert.deepEqual(args.slice(-2), ['--', '- first\n- second']);
});

test("a message from the page to another fleet's lead goes to that lead as written, without the board's mark", () => {
  assert.deepEqual(messageArgs({ address: 't3', text: '  Check the PR again  ' }, board), ['send', 't3', '--', 'Check the PR again']);
});

test('a message to an agent outside any tab, or to one no longer on the board, is refused', () => {
  for (const address of ['other-mac/t9', 't99']) {
    assert.throws(() => messageArgs({ address, text: 'hello' }, board), /not one of your fleets/);
  }
});

test('a message to a fleet whose lead is a plain program, not Claude or Codex, is refused, since a shell would run it', () => {
  const withShell = { fleets: [...board.fleets, { name: 'scratch', snooze: null, agents: [{ address: 't5', app: 'zsh' }] }] };
  assert.throws(() => messageArgs({ address: 't5', text: 'ls' }, withShell), /isn't Claude or Codex/);
});

test("a message from the page to a fleet's worker goes to that worker as written", () => {
  const withWorkers = {
    fleets: [
      ...board.fleets,
      { name: 'kitchen timer', snooze: null, agents: [{ address: 't7', app: 'claude-code' }], worker_rows: [{ address: 't8', app: 'codex' }, { address: 't9', app: 'node' }] },
    ],
  };
  assert.deepEqual(messageArgs({ address: 't8', text: 'Run the tests again' }, withWorkers), ['send', 't8', '--', 'Run the tests again']);
  assert.throws(() => messageArgs({ address: 't9', text: 'hi' }, withWorkers), /isn't Claude or Codex/);
});

test('closing a fleet from the page starts with the takedown plan for the lead it names', () => {
  assert.deepEqual(closeArgs({ address: 't3' }, board), ['retire', 't3']);
});

test("the page can't close the overlord's own fleet, or one that isn't on the board", () => {
  assert.throws(() => closeArgs({ address: 't0' }, board), /overlord's own/);
  assert.throws(() => closeArgs({ address: 't99' }, board), /not one of your fleets/);
});

// A takedown plan: the fleet's two leads, a hidden worker, and a container.
const plan = { end: [{ address: 't2' }, { address: 't3' }, { address: 't6' }], containers: ['garden-18-db'], busy: [] };

test('pressing "Close it" ends exactly what the box listed', () => {
  const listed = closeItems(plan);
  assert.deepEqual(listed, ['container:garden-18-db', 't2', 't3', 't6']);
  assert.deepEqual(confirmClose({ address: 't3', expect: listed }, plan), ['retire', 't3', '--yes']);
});

test('pressing "Close it" is refused when what the fleet would end has changed since the box listed it', () => {
  assert.throws(() => confirmClose({ address: 't3', expect: ['t2', 't3'] }, plan), /changed/);
  assert.throws(() => confirmClose({ address: 't3' }, plan), /changed/);
});

test('pressing "Close it" is refused while something in the fleet is working or waiting on the user', () => {
  assert.throws(() => confirmClose({ address: 't3', expect: closeItems(plan) }, { ...plan, busy: ['t6'] }), /t6 is working or waiting on you/);
});

test('pressing "Got it" on a lead marks its latest answer seen, as opening its tab does', () => {
  const answered = { fleets: [{ name: 'paper kites', snooze: null, agents: [{ address: 't7', app: 'claude-code', turn: 12 }] }] };
  assert.deepEqual(seenArgs({ address: 't7' }, answered), ['label', 't7', 'herdr.seen=12']);
  assert.throws(() => seenArgs({ address: 't8' }, answered), /not one of your fleets/);
});

test('"Close it while snoozed" suspends the fleet of the lead it names, until a time or until resumed', () => {
  assert.deepEqual(actionArgs('snooze', { address: 't1', for: '3h', suspend: true }, board), ['suspend', 't1', '--for', '3h']);
  assert.deepEqual(actionArgs('snooze', { address: 't3', until: '2026-12-17T09:00', suspend: true }, board), ['suspend', 't3', '--until', '2026-12-17 09:00']);
  assert.deepEqual(actionArgs('snooze', { address: 't1', indefinitely: true, suspend: true }, board), ['suspend', 't1']);
  assert.throws(() => actionArgs('snooze', { address: 't0', indefinitely: true, suspend: true }, board), /overlord's own/);
});

test('"Resume" and "Forget" from the page act only on a fleet that is suspended', () => {
  const withSuspended = { ...board, suspended: [{ id: 'tbabc', name: 'garden-18 - watering schedule' }] };
  assert.deepEqual(actionArgs('resume', { id: 'tbabc' }, withSuspended), ['resume', 'tbabc']);
  assert.deepEqual(actionArgs('forget', { id: 'tbabc' }, withSuspended), ['forget', 'tbabc']);
  assert.throws(() => actionArgs('resume', { id: 'tbxyz' }, withSuspended), /isn't suspended/);
  assert.throws(() => actionArgs('forget', { id: '../x' }, withSuspended), /isn't suspended/);
});

test('"Reopen" from the page reopens a recently closed fleet at the top, and "Forget" acts on a closed fleet too', () => {
  const withClosed = { ...board, suspended: [{ id: 'tbsus' }], closed: [{ id: 'tbabc', name: 'garden-51 - seed trays' }] };
  assert.deepEqual(actionArgs('reopen', { id: 'tbabc' }, withClosed), ['reopen', 'tbabc', '--at', '1']);
  assert.deepEqual(actionArgs('forget', { id: 'tbabc' }, withClosed), ['forget', 'tbabc']);
  assert.throws(() => actionArgs('reopen', { id: 'tbsus' }, withClosed), /isn't in Recently closed/);
  assert.throws(() => actionArgs('forget', { id: '../x' }, withClosed), /isn't suspended or recently closed/);
});

test("choosing an effort level on the page types /effort with that level into the Claude agent's tab", () => {
  const quiet = { fleets: [{ name: 'release', agents: [{ address: 't1', app: 'claude-code', state: 'idle' }], worker_rows: [{ address: 't5', app: 'claude-code', state: 'done' }] }] };
  assert.deepEqual(effortArgs({ address: 't1', level: 'max' }, quiet), ['send', 't1', '/effort max']);
  assert.deepEqual(effortArgs({ address: 't5', level: 'medium' }, quiet), ['send', 't5', '/effort medium']);
});

test("the effort can be changed from the page while the agent works, but not while it waits on a question in its tab, which /effort would answer", () => {
  const busy = { fleets: [{ name: 'release', agents: [{ address: 't1', app: 'claude-code', state: 'working' }, { address: 't2', app: 'claude-code', state: 'blocked' }] }] };
  assert.deepEqual(effortArgs({ address: 't1', level: 'max' }, busy), ['send', 't1', '/effort max']);
  assert.throws(() => effortArgs({ address: 't2', level: 'max' }, busy), /question/);
});

test('only a known effort level, for a Claude agent on the board, is typed, so nothing else reaches its tab', () => {
  const fleets = { fleets: [{ name: 'x', agents: [{ address: 't1', app: 'claude-code', state: 'idle' }, { address: 't3', app: 'codex', state: 'idle' }] }] };
  for (const level of ['extreme', 'max; rm -rf ~', undefined]) {
    assert.throws(() => effortArgs({ address: 't1', level }, fleets), /Pick one of/);
  }
  assert.throws(() => effortArgs({ address: 't3', level: 'high' }, fleets), /Only Claude/);
  assert.throws(() => effortArgs({ address: 't99', level: 'high' }, fleets), /not one of your fleets/);
});

test('renaming a fleet from the page asks overlord.sh to rename the tab holding the lead it names, trimmed', () => {
  assert.deepEqual(actionArgs('rename', { address: 't1', name: '  potting bench layout  ' }, board), ['rename', 't1', 'potting bench layout']);
});

test("a fleet can't be renamed to nothing, to more than 80 characters, across lines, or to a name that reads as snoozed", () => {
  const refused = [['', /Give it a name/], ['   ', /Give it a name/], [undefined, /Give it a name/], ['x'.repeat(81), /80 characters/], ['two\nlines', /one line/], ['...later, spring planting', /marks a snoozed fleet/]];
  for (const [name, why] of refused) {
    assert.throws(() => actionArgs('rename', { address: 't1', name }, board), why);
  }
});

test("the page can't rename the overlord's own fleet, or one that isn't on the board", () => {
  assert.throws(() => actionArgs('rename', { address: 't0', name: 'boss' }, board), /overlord's own/);
  assert.throws(() => actionArgs('rename', { address: 't99', name: 'x' }, board), /not one of your fleets/);
});

test("closing a scheduled job's own chat ends only that chat, not other programs in the folder it shares; a chat a job only writes to closes as any fleet", () => {
  const withJob = (own) => ({ ...board, fleets: [{ ...board.fleets[1], jobs: [{ id: 'job-1', own }] }] });
  assert.deepEqual(closeArgs({ address: 't1' }, withJob(true)), ['retire', 't1', '--only-fleet']);
  assert.deepEqual(closeArgs({ address: 't1' }, withJob(false)), ['retire', 't1']);
});

test("a job runs in a new chat, or in the chat of a fleet's agent or a branch of it, never the overlord's or one on another machine", () => {
  assert.deepEqual(jobChat({ chat: 'new' }, board), { how: 'new' });
  const { how, fleet, agent } = jobChat({ chat: 'branch', address: 't3' }, board);
  assert.deepEqual([how, fleet.name, agent.address], ['branch', 'garden-24 - seed catalog', 't3']);
  assert.throws(() => jobChat({ chat: 'same', address: 't0' }, board), /overlord/);
  assert.throws(() => jobChat({ chat: 'same', address: 'other-mac/t9' }, board));
  assert.throws(() => jobChat({ chat: 'other', address: 't3' }, board), /Choose/);
});
