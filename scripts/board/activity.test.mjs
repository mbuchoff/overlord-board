import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activity, dismissFailure, track } from './web/src/activity.js';
import { clickGuard } from './web/src/answered.js';

test('the top bar shows each request while it is out, and nothing once the board has answered', async () => {
  let answer;
  const sent = track('Marking read', () => new Promise((resolve) => { answer = resolve; }));
  assert.deepEqual(activity().running.map((j) => j.label), ['Marking read']);
  answer({ ok: true });
  assert.deepEqual(await sent, { ok: true });
  assert.deepEqual(activity().running, []);
});

test("a background request that fails is reported in the top bar until dismissed; one whose own box shows the error isn't", async () => {
  await assert.rejects(track('Snoozing', async () => { throw new Error('no such fleet'); }));
  assert.equal(activity().failed, null);
  await assert.rejects(track('Marking read', async () => { throw new Error('The board said 502.'); }, { background: true }));
  assert.deepEqual(activity().failed, { label: 'Marking read', message: 'The board said 502.' });
  assert.deepEqual(activity().running, []);
  dismissFailure();
  assert.equal(activity().failed, null);
});

test('"Got it" ignores a second click within half a second, so the second click of a double-click doesn\'t mark the entry that moved up', () => {
  const allow = clickGuard(500);
  assert.equal(allow(1000), true);
  assert.equal(allow(1300), false);
  assert.equal(allow(1501), true);
});
