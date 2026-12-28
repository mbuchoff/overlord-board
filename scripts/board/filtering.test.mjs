import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyFilters, stateCounts } from './web/src/filtering.js';

const lead = (address, state) => ({ address, state });
const board = {
  fleets: [
    { id: 'o', name: 'robot overlord', overlord: true, snooze: null, agents: [lead('t0', 'working')] },
    { id: 'a', name: 'alpha', overlord: false, snooze: null, agents: [lead('t1', 'done'), lead('t2', 'idle')] },
    { id: 'b', name: 'bravo', overlord: false, snooze: null, agents: [lead('t3', 'blocked')] },
    { id: 'c', name: 'charlie', overlord: false, snooze: { until: null, name: 'charlie' }, agents: [lead('t4', 'done')] },
  ],
  elsewhere: [lead('x1', 'idle')],
};
const shown = (filters) => {
  const { fleets, elsewhere } = applyFilters(board, { hideSnoozed: false, states: [], ...filters });
  return { fleets: fleets.map((f) => [f.name, f.agents.map((a) => a.address)]), elsewhere: elsewhere.map((a) => a.address) };
};

test('with no filters on, every fleet and agent shows', () => {
  assert.deepEqual(shown({}), {
    fleets: [['robot overlord', ['t0']], ['alpha', ['t1', 't2']], ['bravo', ['t3']], ['charlie', ['t4']]],
    elsewhere: ['x1'],
  });
});

test('picking states shows only leads in those states, hiding fleets left with none, but always shows the overlord', () => {
  assert.deepEqual(shown({ states: ['done', 'blocked'] }), {
    fleets: [['robot overlord', ['t0']], ['alpha', ['t1']], ['bravo', ['t3']], ['charlie', ['t4']]],
    elsewhere: [],
  });
});

test('a fleet showing only some of its leads still knows how many leads it has', () => {
  const alpha = applyFilters(board, { hideSnoozed: false, states: ['idle'] }).fleets.find((f) => f.name === 'alpha');
  assert.equal(alpha.leads, 2);
});

test('Hide snoozed hides snoozed fleets whatever states are picked', () => {
  assert.deepEqual(shown({ hideSnoozed: true, states: ['done'] }).fleets, [['robot overlord', ['t0']], ['alpha', ['t1']]]);
});

test("the state counts leave out the overlord's own fleet and the snoozed fleets Hide snoozed hides", () => {
  const counts = (hideSnoozed) => Object.fromEntries(stateCounts(board, { hideSnoozed, states: [] }));
  assert.deepEqual(counts(false), { working: 0, blocked: 1, error: 0, done: 2, idle: 2, suspended: 0 });
  assert.deepEqual(counts(true), { working: 0, blocked: 1, error: 0, done: 1, idle: 2, suspended: 0 });
});

const suspendedBoard = {
  ...board,
  suspended: [{ id: 'tbs', name: 'garden-18 - watering schedule', priority: 4, wake: null, suspended_at: 1, leads: [{ address: 't9', app: 'claude-code', cwd: '/w/garden-18', session: 's1' }] }],
};

test('a suspended fleet shows after the open ones, its leads in the state "suspended"', () => {
  const { fleets } = applyFilters(suspendedBoard, { hideSnoozed: false, states: [] });
  const last = fleets.at(-1);
  assert.deepEqual([last.name, last.agents.map((a) => [a.address, a.state])], ['garden-18 - watering schedule', [['t9', 'suspended']]]);
});

test('picking the "suspended" state shows only suspended fleets, besides the overlord', () => {
  const { fleets } = applyFilters(suspendedBoard, { hideSnoozed: false, states: ['suspended'] });
  assert.deepEqual(fleets.map((f) => f.name), ['robot overlord', 'garden-18 - watering schedule']);
});

test('Hide snoozed also hides suspended fleets, and the state counts leave them out then', () => {
  assert.equal(applyFilters(suspendedBoard, { hideSnoozed: true, states: [] }).fleets.some((f) => f.suspended), false);
  assert.equal(Object.fromEntries(stateCounts(suspendedBoard, { hideSnoozed: false, states: [] })).suspended, 1);
  assert.equal(Object.fromEntries(stateCounts(suspendedBoard, { hideSnoozed: true, states: [] })).suspended, 0);
});

test("a fleet with a worker blocked on a prompt shows and counts under blocked, as well as under its lead's own state", () => {
  const waiting = { fleets: [{ id: 'w', name: 'waiting', snooze: null, agents: [lead('t1', 'done')], worker_rows: [lead('w1', 'blocked'), lead('w2', 'working')] }], elsewhere: [] };
  const names = (states) => applyFilters(waiting, { hideSnoozed: false, states }).fleets.map((f) => f.name);
  assert.deepEqual([names(['blocked']), names(['done']), names(['working'])], [['waiting'], ['waiting'], []]);
  const counts = Object.fromEntries(stateCounts(waiting, { hideSnoozed: false, states: [] }));
  assert.deepEqual([counts.blocked, counts.done, counts.working], [1, 1, 0]);
});
