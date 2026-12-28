import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForPause } from './web/src/hold.js';

const fire = (target, type, fields = {}) => target.dispatchEvent(Object.assign(new Event(type), fields));

test('an urgent entry that took over is held until the user stops typing, clicking and moving the pointer for the whole pause', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = new EventTarget();
  let released = 0;
  waitForPause(page, 800, () => released++);
  t.mock.timers.tick(500);
  fire(page, 'keydown');
  t.mock.timers.tick(500);
  fire(page, 'pointerdown');
  t.mock.timers.tick(500);
  fire(page, 'pointermove', { movementX: 4, movementY: 0 });
  t.mock.timers.tick(799);
  assert.equal(released, 0);
  t.mock.timers.tick(1);
  assert.equal(released, 1);
});

test('a user who does nothing gets the entry after one pause', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let released = 0;
  waitForPause(new EventTarget(), 800, () => released++);
  t.mock.timers.tick(799);
  assert.equal(released, 0);
  t.mock.timers.tick(1);
  assert.equal(released, 1);
});

test('the page moving under a pointer that stays put doesn\'t hold the entry longer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = new EventTarget();
  let released = 0;
  waitForPause(page, 800, () => released++);
  t.mock.timers.tick(700);
  fire(page, 'pointermove', { movementX: 0, movementY: 0 });
  t.mock.timers.tick(100);
  assert.equal(released, 1);
});

test('once let go, or stopped, it stops listening and lets go only once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = new EventTarget();
  let released = 0;
  waitForPause(page, 800, () => released++);
  t.mock.timers.tick(800);
  fire(page, 'keydown');
  t.mock.timers.tick(5000);
  assert.equal(released, 1);

  let other = 0;
  const stop = waitForPause(page, 800, () => other++);
  t.mock.timers.tick(400);
  stop();
  fire(page, 'keydown');
  t.mock.timers.tick(5000);
  assert.equal(other, 0);
});
