import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afterShowing, afterSkip, afterWait, focusEntry, reopened, START, waitEnds } from './web/src/focus.js';
import { keepShown, needsYou, withNothingRunning } from './web/src/question.js';

const fleet = (address, priority, fields = {}) => ({
  id: address, priority, name: address,
  agents: [{ address, app: 'codex', state: 'done', turn: 1, reply: { at: 1, text: 'The samples are ready.' }, ...fields }],
});
const entries = (fleets, options = {}) => withNothingRunning(
  keepShown(needsYou(fleets, new Set(), new Set(), options), [], fleets, new Set(), options).needs,
  fleets,
);

test('A hidden progress reply gives the next fleet one turn before the original priority order resumes', () => {
  const first = fleet('glaze', 1, { reply: { at: 2, kind: 'nothing', text: 'The kiln is warming.' } });
  const second = fleet('handles', 4);
  const third = fleet('shelves', 5);
  const round = entries([first, second, third], { hideNeedless: true });
  const sent = { ...round[0], why: 'sent' };
  const place = afterShowing(START, sent, null);
  const wait = { until: 30_000, writing: false };
  assert.equal(waitEnds(wait, sent), 30_000);
  assert.equal(focusEntry(round, place, null, sent).need, sent);
  const next = afterWait(place, round, sent);
  assert.equal(focusEntry(round, next).need.fleet.id, 'handles');

  const withoutSecond = entries([first, third]);
  assert.equal(focusEntry(withoutSecond, next).need.fleet.id, 'glaze');
  const skipped = afterSkip(afterSkip(place, round[1], null), round[2], null);
  assert.equal(focusEntry(round, afterWait(skipped, round, sent)).need.fleet.id, 'glaze');
});

test('A different blocked prompt reopens a skipped fleet even at the same turn and time', () => {
  const blocked = (signature) => fleet('glaze', 1, { state: 'blocked', since_ms: 3, prompt: { signature } });
  const before = entries([blocked('approve-samples')]);
  const after = entries([blocked('approve-chart')]);
  const skipped = afterSkip(afterShowing(START, before[0], null), before[0], null);
  assert.equal(focusEntry(before, skipped).need, null);
  assert.equal(focusEntry(after, skipped).need, after[0]);
});

test('Reload keeps a skipped reply skipped while the board checks it', () => {
  const catalog = (kind) => fleet('catalog', 1, { unseen: true, reply: { at: 3, kind, text: 'The layout is ready.' } });
  const other = fleet('wheel', 2);
  const fleets = [catalog('news'), other];
  const before = entries(fleets, { hideNeedless: true });
  const skipped = afterSkip(afterShowing(START, before[0], null), before[0], null);
  const checking = [catalog('checking'), other];
  const reloaded = reopened(skipped, entries(checking, { hideNeedless: true }), checking);
  assert.equal(focusEntry(entries(fleets), reloaded).need.fleet.id, 'wheel');
});

test('Skipping an urgent answer visits the next urgent Nothing running card before later urgent answers', () => {
  const [first, second, third] = [
    fleet('seeds', 1, { unseen: true }),
    fleet('orchard', 2),
    fleet('shed', 3, { unseen: true }),
  ].map((entry) => ({ ...entry, urgent: true }));
  const round = entries([first, second, third]);
  const skipped = afterSkip(afterShowing(START, round[0], null), round[0], null);
  assert.equal(focusEntry(round, skipped).need.fleet.id, 'orchard');
});

test('An older skip applies to the same snooze wake after the label changes to Snooze ended', () => {
  const oldWake = fleet('seeds', 1, { snooze_ended: true, wake_id: 'morning' });
  const needs = entries([oldWake]);
  const skipped = afterSkip(afterShowing(START, needs[0], null), needs[0], null);
  const dismissal = new Set(['seeds@1']);
  const woken = needsYou([oldWake], dismissal).map((entry) => ({ ...entry, key: 'seeds@1@wake@morning' }));
  assert.equal(woken[0].why, 'woken');
  assert.equal(focusEntry(woken, skipped).need, null);
  assert.equal(focusEntry(woken, reopened(skipped, woken, [oldWake])).need, null);

  const newWake = fleet('seeds', 1, { snooze_ended: true, wake_id: 'afternoon' });
  const again = entries([newWake]);
  assert.equal(focusEntry(again, reopened(skipped, again, [newWake])).need.fleet.id, 'seeds');
});

test('An upgrade keeps an urgent quiet skip while a released skip stays released', () => {
  const first = { ...fleet('seeds', 1), urgent: true };
  const second = fleet('orchard', 2);
  const round = entries([first, second]);
  const legacySkip = { skipped: ['seeds|idle|seeds@1@idle|'], skippedUrgent: [] };
  assert.equal(focusEntry(round, reopened(legacySkip, round)).need.fleet.id, 'orchard');
  assert.equal(focusEntry(round, reopened({ ...legacySkip, version: 1 }, round)).need.fleet.id, 'seeds');
});
