import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atDeadline, beginDelivery, deliveryStatus, savedDeliveries, saveDeliveries, settleDelivery, syncDeliveries } from './web/src/deliveries.js';

test('The first Send warns at its original deadline even while a second Send is pending or fails', () => {
  const values = new Map();
  const storage = { getItem: values.get.bind(values), setItem: values.set.bind(values) };
  const address = 'catalog-lead';
  const confirmed = { key: 'catalog-lead@5', state: 'catalog-lead:done:5', id: 'first', until: 30 };
  const leads = new Map([[address, confirmed.state]]);
  const pending = beginDelivery(new Map([[address, confirmed]]), address, { ...confirmed, id: 'second', until: Infinity });
  saveDeliveries(storage, pending);
  assert.deepEqual(savedDeliveries(storage).get(address), confirmed);
  assert.equal(deliveryStatus(pending, leads, [], 29).nextCheck, 30);
  const expired = deliveryStatus(pending, leads, [], 30);
  assert(expired.stalled.has(confirmed.state));
  assert(!expired.replied.has(confirmed.state));
  assert(expired.hidden.has(confirmed.key));
  const failed = settleDelivery(pending, address, 'second', null);
  assert(deliveryStatus(failed, leads, [], 31).stalled.has(confirmed.state));
  const replaced = settleDelivery(pending, address, 'second', 60);
  assert.equal(deliveryStatus(replaced, leads, [], 31).nextCheck, 60);
  const leadStarted = syncDeliveries(pending, new Map([[address, 'catalog-lead:working:5']]));
  assert.equal(deliveryStatus(leadStarted, leads, [], 31).stalled.size, 0);
  assert.equal(settleDelivery(leadStarted, address, 'second', null).size, 0);
});

test('A confirmed send survives reload even while the browser saves its acknowledgment', () => {
  const values = new Map();
  const storage = { getItem: values.get.bind(values), setItem: values.set.bind(values) };
  const delivery = { key: 'catalog-lead@5', state: 'catalog-lead:done:5', id: 'request', until: Infinity };
  const leads = new Map([['catalog-lead', delivery.state]]);
  const live = new Map([['catalog-lead', delivery]]);
  const confirmed = settleDelivery(live, 'catalog-lead', delivery.id, 30, true);
  assert(deliveryStatus(confirmed, leads, [], 31).hidden.has(delivery.key));
  saveDeliveries(storage, confirmed);
  const restored = savedDeliveries(storage);
  assert(deliveryStatus(restored, leads, [], 31).stalled.has(delivery.state));
  const starting = syncDeliveries(confirmed, new Map());
  assert(deliveryStatus(starting, new Map(), [], 31).hidden.has(delivery.key));
  assert.equal(settleDelivery(starting, 'catalog-lead', delivery.id, 30).size, 0);
});

test('A delivery deadline is checked again if the clock moves back before its timer fires', () => {
  let clock = 10;
  let pending;
  const ran = [];
  atDeadline(30, (time) => ran.push(time), {
    now: () => clock,
    schedule: (callback, delay) => { pending = { callback, delay }; },
  });
  assert.equal(pending.delay, 20);
  clock = 5;
  pending.callback();
  assert.deepEqual(ran, []);
  assert.equal(pending.delay, 25);
  clock = 30;
  pending.callback();
  assert.deepEqual(ran, [30]);
});
