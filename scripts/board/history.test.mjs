import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityOf, firstNew, mergeMessages } from './web/src/history.js';

const m = (id, who, at, text = id) => ({ id, who, at, text });

test('a refreshed page of the conversation adds the new messages after the ones shown and updates any that changed, without repeating them', () => {
  const shown = [m('a', 'you', 1), m('b', 'agent', 2, 'Looking.')];
  assert.deepEqual(mergeMessages(shown, [m('b', 'agent', 2, 'Looking again.'), m('c', 'agent', 3)]), [m('a', 'you', 1), m('b', 'agent', 2, 'Looking again.'), m('c', 'agent', 3)]);
});

test('an earlier page of the conversation goes before the messages shown', () => {
  assert.deepEqual(mergeMessages([m('c', 'agent', 3)], [m('a', 'you', 1), m('b', 'agent', 2)]).map((x) => x.id), ['a', 'b', 'c']);
});

test("what's new in the conversation starts just after the user's last message", () => {
  assert.equal(firstNew([m('a', 'you', 1), m('b', 'agent', 2), m('c', 'you', 3), m('d', 'agent', 4), m('e', 'note', 5)]), 3);
  // Nothing after it yet: nothing is new.
  assert.equal(firstNew([m('a', 'agent', 1), m('b', 'you', 2)]), -1);
  // No message from the user in view: it's all new.
  assert.equal(firstNew([m('a', 'note', 1), m('b', 'agent', 2)]), 0);
});

test('the end of the conversation says the agent is working while it works, with what it says it is doing and since when', () => {
  assert.deepEqual(activityOf({ state: 'working', since_ms: 5, msg: 'Running tests' }), { kind: 'working', since: 5, what: 'Running tests' });
  assert.deepEqual(activityOf({ state: 'working', since_ms: 5, msg: '' }, true), { kind: 'working', since: 5, what: null });
});

test('a message just sent from the page shows as sent until the agent starts on it; an agent that is stuck or has nothing pending shows nothing', () => {
  assert.deepEqual(activityOf({ state: 'done' }, true), { kind: 'sent' });
  assert.deepEqual(activityOf({ state: 'idle' }, true), { kind: 'sent' });
  assert.equal(activityOf({ state: 'done' }), null);
  // Done with a background shell still running: not working.
  assert.equal(activityOf({ state: 'done', background: 'npm run dev' }), null);
  assert.equal(activityOf({ state: 'blocked' }, true), null);
  assert.equal(activityOf({ state: 'error' }, true), null);
});

test("with the time the user last cleared an agent's entry, what's new starts after that", () => {
  const messages = [{ who: 'you', text: 'go', at: 1 }, { who: 'agent', text: 'a', at: 2 }, { who: 'agent', text: 'b', at: 4 }];
  assert.equal(firstNew(messages, 2), 2);
  assert.equal(firstNew(messages, 0), 1);
  assert.equal(firstNew(messages, 9), -1);
});

test("changing the agent's effort isn't a reply: what was new before it still is, and the change itself isn't", () => {
  const asked = { id: 'u1', who: 'you', text: 'do it', at: 1 };
  const answer = { id: 'a1', who: 'agent', text: 'Done.', at: 2 };
  const change = [{ id: 'c1', who: 'you', text: '/effort max', at: 3 }, { id: 'n1', who: 'note', text: 'Set effort level to max (this session only): Maximum capability', at: 3 }];
  assert.equal(firstNew([asked, answer, ...change]), 1);
  assert.equal(firstNew([asked, ...change]), -1);
  assert.equal(firstNew([asked, ...change, answer]), 1);
  assert.equal(firstNew(change), -1);
});
