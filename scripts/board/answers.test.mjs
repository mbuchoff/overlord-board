import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answeredParts, answersOf, draftOf, formFrom, pick, toggleOwn, typed } from './web/src/answers.js';

const parts = [{ multi: false, options: [{}, {}] }, { multi: true, options: [{}, {}, {}] }];
const blank = () => formFrom('', parts);

test('a part that takes one answer keeps the last choice picked; one that takes several keeps them all until each is unpicked', () => {
  let form = pick(pick(blank(), parts, 0, 0), parts, 0, 1);
  form = pick(pick(pick(form, parts, 1, 2), parts, 1, 0), parts, 1, 2);
  assert.deepEqual(answersOf(form), [{ picked: [1], text: '' }, { picked: [0], text: '' }]);
});

test("the user's own words take the place of a choice where one answer is taken, and come on top of the choices where several are", () => {
  let form = pick(pick(blank(), parts, 0, 0), parts, 1, 1);
  form = typed(toggleOwn(form, parts, 0), 0, ' teal ');
  form = typed(toggleOwn(form, parts, 1), 1, '12px');
  assert.deepEqual(answersOf(form), [{ picked: [], text: 'teal' }, { picked: [1], text: '12px' }]);
  form = pick(form, parts, 0, 1);
  assert.deepEqual(answersOf(form)[0], { picked: [1], text: '' });
  // Opening the box again brings the words back.
  assert.deepEqual(answersOf(toggleOwn(form, parts, 0))[0], { picked: [], text: 'teal' });
});

test('a part counts as answered once it has a choice or words, not when its box is open and empty', () => {
  const open = toggleOwn(blank(), parts, 0);
  assert.equal(answeredParts(open), 0);
  assert.equal(answeredParts(typed(open, 0, '  ')), 0);
  assert.equal(answeredParts(pick(typed(open, 0, 'teal'), parts, 1, 0)), 2);
});

test("what's filled in survives a reload, and a blank form or one for other parts starts over", () => {
  const form = typed(toggleOwn(pick(blank(), parts, 1, 2), parts, 0), 0, 'teal');
  assert.deepEqual(formFrom(draftOf(form), parts), form);
  assert.equal(draftOf(toggleOwn(blank(), parts, 0)), '');
  assert.deepEqual(formFrom(draftOf(form), parts.slice(1)), [{ picked: [], own: false, text: '' }]);
});
