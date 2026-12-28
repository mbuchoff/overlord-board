import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atWork, spinnerOf } from './web/src/working.js';

const fleet = (leads, workers = [], fields = {}) => ({
  id: 'f',
  agents: leads.map((state, i) => ({ address: `lead${i}`, state })),
  worker_rows: workers.map((state, i) => ({ address: `worker${i}`, state })),
  ...fields,
});
const names = (...args) => atWork(...args).map((a) => a.address);

test('a fleet is at work while a lead works, or while a worker does and its lead waits for it', () => {
  assert.deepEqual(names(fleet(['working'])), ['lead0']);
  assert.deepEqual(names(fleet(['done'], ['done', 'working', 'live'])), ['worker1']);
  assert.deepEqual(names(fleet(['idle', 'working'], ['working'])), ['lead1', 'worker0']);
});

test('a fleet whose agents have all stopped is not at work, whether or not it needs the user', () => {
  assert.deepEqual(names(fleet(['done'], ['done', 'live'])), []);
  assert.deepEqual(names(fleet(['idle'])), []);
});

test('a fleet waiting on the user is not shown at work, even while something in it works', () => {
  assert.deepEqual(names(fleet(['working']), true), []);
  assert.deepEqual(names(fleet(['blocked', 'working'], ['working'])), []);
  assert.deepEqual(names(fleet(['error'], ['working'])), []);
});

test('an agent outside any tab, which has no workers listed, can be at work', () => {
  assert.deepEqual(names({ id: null, agents: [{ address: 'x', state: 'working' }] }), ['x']);
});

test('the spinner turns while a fleet works or waits for something that runs, unless it needs the user', () => {
  const standing = { state: 'waiting', line: 'Waiting for the build', by: 'worker0' };
  const waiting = fleet(['done'], ['live'], { standing });
  assert.equal(spinnerOf(waiting), 'Waiting for the build (worker0)');
  assert.equal(spinnerOf(waiting, new Set(['f'])), null);
  assert.equal(spinnerOf(fleet(['done'], ['live'])), null);
  assert.equal(spinnerOf(fleet(['blocked'], ['live'], { standing })), null);
  assert.match(spinnerOf(fleet(['done'], ['working'])), /worker0/);
});
