import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closedSince, findClosed, listClosed, removeClosed, reopened, saveClosed, noteFleets } from './closed.mjs';

const lead = (address, session, app = 'claude-code') => ({ address, app, name: null, cwd: '/Users/me/repos/x', session, argv: ['claude', '--resume', session], unseen: false });
const fleet = (id, name, priority, ...agents) => ({ id, name, priority, overlord: false, agents: agents.map((address) => ({ address })) });
const quiet = { running: new Set(), suspended: new Set() };

test('the board notes each open fleet under its name without a snooze mark, but not its own fleet', async () => {
  const fleets = [
    { ...fleet('tb0', 'robot overlord', 0, 't1'), overlord: true },
    fleet('tb1', '...12/17 9am, seed trays', 1, 't2'),
  ];
  const notes = await noteFleets(fleets, {}, async (f) => f.agents.map((a) => lead(a.address, `s-${a.address}`)));
  assert.deepEqual(Object.keys(notes), ['tb1']);
  assert.equal(notes.tb1.name, 'seed trays');
  assert.equal(notes.tb1.priority, 1);
  assert.deepEqual(notes.tb1.leads.map((l) => l.session), ['s-t2']);
});

test("when a fleet's leads can't be looked up this time, the board keeps what it noted before", async () => {
  const before = { tb1: { name: 'seed trays', priority: 1, leads: [lead('t2', 's2')] } };
  const notes = await noteFleets([fleet('tb1', 'seed trays', 3, 't2')], before, async () => { throw new Error('hc get failed'); });
  assert.deepEqual(notes.tb1.leads, before.tb1.leads);
  assert.equal(notes.tb1.priority, 3);
});

test("a fleet whose tab has gone and whose leads aren't running anywhere has closed", () => {
  const before = { tb1: { name: 'seed trays', priority: 1, leads: [lead('t2', 's2')] }, tb2: { name: 'kitchen timer', priority: 2, leads: [lead('t3', 's3')] } };
  const now = { tb2: before.tb2 };
  assert.deepEqual(closedSince(before, now, quiet), [{ id: 'tb1', ...before.tb1 }]);
});

test('a suspended fleet, one whose lead still runs outside its tab, and one whose conversation is open in another fleet have not closed', () => {
  const before = {
    tb1: { name: 'suspended', priority: 1, leads: [lead('t2', 's2')] },
    tb2: { name: 'moved out of its tab', priority: 2, leads: [lead('t3', 's3')] },
    tb3: { name: 'restarted', priority: 3, leads: [lead('t4', 's4')] },
  };
  const now = { tb9: { name: 'restarted', priority: 3, leads: [lead('t9', 's4')] } };
  assert.deepEqual(closedSince(before, now, { running: new Set(['t3']), suspended: new Set(['tb1']) }), []);
});

test('a closed fleet is kept once, the latest closed first, and closing the same conversation again replaces its older entry', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'closed-'));
  await saveClosed(dir, { id: 'tbA', name: 'seed trays', priority: 1, leads: [lead('t2', 's2')] }, 1000);
  await saveClosed(dir, { id: 'tbB', name: 'kitchen timer', priority: 4, leads: [lead('t3', 's3')] }, 2000);
  const again = await saveClosed(dir, { id: 'tbB', name: 'renamed meanwhile', priority: 5, leads: [lead('t3', 's3')] }, 3000);
  assert.equal(again.closed_at, 2000, 'a second look at the same closing keeps the first');
  assert.deepEqual((await listClosed(dir)).map((r) => r.id), ['tbB', 'tbA']);

  // Seed trays, reopened some other way, closed again from a new tab.
  await saveClosed(dir, { id: 'tbC', name: 'seed trays', priority: 2, leads: [lead('t7', 's2')] }, 4000);
  assert.deepEqual((await listClosed(dir)).map((r) => r.id), ['tbC', 'tbB']);
  assert.equal((await findClosed(dir, 'seed trays')).id, 'tbC');

  await removeClosed(dir, 'tbC');
  assert.deepEqual((await listClosed(dir)).map((r) => r.id), ['tbB']);
  await assert.rejects(removeClosed(dir, '../x'), /not a closed fleet's id/);
});

// The stable and dev boards each keep the fleets they see close, at the same moment.
test('a fleet closed while two boards run is kept once, without either board failing to keep it', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'closed-'));
  const closing = { id: 'tbA', name: 'seed trays', priority: 1, leads: [lead('t2', 's2')] };
  for (let i = 0; i < 20; i++) {
    await removeClosed(dir, 'tbA');
    await Promise.all([saveClosed(dir, closing, 1000), saveClosed(dir, closing, 1000)]);
  }
  assert.deepEqual((await listClosed(dir)).map((r) => r.name), ['seed trays']);
});

test('a closed fleet whose conversation is open in a fleet on the board again counts as reopened', () => {
  const closed = [{ id: 'tbA', leads: [lead('t2', 's2')] }, { id: 'tbB', leads: [lead('t3', 's3')] }];
  const now = { tb9: { name: 'seed trays', priority: 1, leads: [lead('t9', 's2')] } };
  assert.deepEqual(reopened(closed, now).map((r) => r.id), ['tbA']);
});
