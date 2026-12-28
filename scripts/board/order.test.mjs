import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropPriority, dropTarget, movedTo } from './web/src/order.js';

test('dropping a fleet before another takes that fleet\'s priority when moving up, and the one above it when moving down', () => {
  assert.equal(dropPriority(5, 2, 'before'), 2);
  assert.equal(dropPriority(2, 5, 'before'), 4);
});

test('dropping a fleet after another takes the priority below it when moving up, and that fleet\'s when moving down', () => {
  assert.equal(dropPriority(5, 2, 'after'), 3);
  assert.equal(dropPriority(2, 5, 'after'), 5);
});

test('a moved fleet takes its new place and the fleets are numbered again, with the overlord\'s own still first', () => {
  const fleets = [
    { id: 'o', overlord: true, priority: 0 },
    { id: 'a', overlord: false, priority: 1 },
    { id: 'b', overlord: false, priority: 2 },
    { id: 'c', overlord: false, priority: 3 },
  ];
  assert.deepEqual(movedTo(fleets, 'c', 1).map((f) => [f.id, f.priority]), [['o', 0], ['c', 1], ['a', 2], ['b', 3]]);
  assert.deepEqual(movedTo(fleets, 'a', 3).map((f) => [f.id, f.priority]), [['o', 0], ['b', 1], ['c', 2], ['a', 3]]);
});

// Four fleets stacked down the screen, the second twice as tall as the rest.
const stacked = [
  { id: 'a', priority: 1, top: 0, bottom: 50 },
  { id: 'b', priority: 2, top: 50, bottom: 150 },
  { id: 'c', priority: 3, top: 150, bottom: 200 },
  { id: 'd', priority: 4, top: 200, bottom: 250 },
];

test('a dragged fleet goes to the gap between fleets nearest the pointer, whichever row it is over', () => {
  assert.deepEqual(dropTarget(stacked, 'd', 90), { id: 'b', where: 'before', at: 2 });
  assert.deepEqual(dropTarget(stacked, 'd', 110), { id: 'c', where: 'before', at: 3 });
  assert.deepEqual(dropTarget(stacked, 'a', 160), { id: 'b', where: 'after', at: 2 });
  assert.deepEqual(dropTarget(stacked, 'a', 190), { id: 'c', where: 'after', at: 3 });
});

test('a fleet dropped above every fleet becomes the first, and one dropped below them all the last, however far away', () => {
  assert.deepEqual(dropTarget(stacked, 'c', -400), { id: 'a', where: 'before', at: 1 });
  assert.deepEqual(dropTarget(stacked, 'b', 5000), { id: 'd', where: 'after', at: 4 });
});

test('a fleet dropped on itself or the gaps on either side of it stays where it is', () => {
  for (const y of [55, 100, 145, 30, 170]) assert.equal(dropTarget(stacked, 'b', y), null, `at ${y}`);
  assert.equal(dropTarget(stacked, 'a', -50), null);
  assert.equal(dropTarget(stacked, 'd', 900), null);
  assert.equal(dropTarget(stacked, 'gone', 100), null);
});

test('with fleets filtered out, a fleet passes as few of the hidden ones as it can', () => {
  // #2, #3, #5 and #6 are hidden.
  const shown = [
    { id: 'a', priority: 1, top: 0, bottom: 50 },
    { id: 'd', priority: 4, top: 50, bottom: 100 },
    { id: 'g', priority: 7, top: 100, bottom: 150 },
  ];
  // Moving #7 up between #1 and #4: just before #4.
  assert.deepEqual(dropTarget(shown, 'g', 50), { id: 'd', where: 'before', at: 4 });
  // Moving #1 down between #4 and #7: just after #4.
  assert.deepEqual(dropTarget(shown, 'a', 100), { id: 'd', where: 'after', at: 4 });
});
