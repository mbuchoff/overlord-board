import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerDraftKey, draftKey, draftStore } from './web/src/drafts.js';

// The browser's storage, as the page sees it across reloads.
function storage() {
  const items = new Map();
  return { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, String(v)) };
}

test('a message being typed to an agent is still there after the page reloads, until it is sent', () => {
  const kept = storage();
  draftStore(kept).set('t1f3', 'Print the map once the legend fits', 1000);
  assert.equal(draftStore(kept).get('t1f3', 2000), 'Print the map once the legend fits');
  draftStore(kept).set('t1f3', '', 3000);
  assert.equal(draftStore(kept).get('t1f3', 4000), '');
});

test("each agent keeps its own draft, and a message to the overlord doesn't mix with them", () => {
  const drafts = draftStore(storage());
  drafts.set('t1f3', 'to seed labels', 1000);
  drafts.set('overlord', 'to you', 1000);
  assert.deepEqual([drafts.get('t1f3', 1500), drafts.get('overlord', 1500), drafts.get('t1kj', 1500)], ['to seed labels', 'to you', '']);
});

test('a draft left for a day is dropped', () => {
  const drafts = draftStore(storage());
  drafts.set('t1f3', 'old', 0);
  assert.equal(drafts.get('t1f3', 24 * 3600_000 + 1), '');
});

test("an answer being typed to an agent's prompt is kept apart from a message to that agent, and isn't offered for its next prompt", () => {
  const drafts = draftStore(storage());
  drafts.set(answerDraftKey('t1f3', 'aaaa'), 'teal', 1000);
  assert.deepEqual([drafts.get(answerDraftKey('t1f3', 'aaaa'), 1500), drafts.get(draftKey('t1f3'), 1500), drafts.get(answerDraftKey('t1f3', 'bbbb'), 1500)], ['teal', '', '']);
});
