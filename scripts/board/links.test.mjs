import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkTarget, plainPath } from './web/src/links.js';

test("a file:// link in an agent's message keeps its target, so the board can open the file", () => {
  assert.equal(linkTarget('file:///Users/example/repos/garden-24-seed-catalog/planting-order.txt'), 'file:///Users/example/repos/garden-24-seed-catalog/planting-order.txt');
});

test("web links and paths in an agent's message keep their targets, and a script link is still dropped", () => {
  assert.equal(linkTarget('https://example.com/project/reviews/1'), 'https://example.com/project/reviews/1');
  assert.equal(linkTarget('evidence/garden-2026-12-17.md'), 'evidence/garden-2026-12-17.md');
  assert.equal(linkTarget('javascript:alert(1)'), '');
});

test("a file's own page shows the path its link names, without file:// and with spaces spelled out", () => {
  assert.equal(plainPath('file:///Users/example/repos/garden-24-seed-catalog/greenhouse-notes.txt'), '/Users/example/repos/garden-24-seed-catalog/greenhouse-notes.txt');
  assert.equal(plainPath('/Users/example/repos/adhoc/Spring%20planting%20dates.xlsx'), '/Users/example/repos/adhoc/Spring planting dates.xlsx');
  assert.equal(plainPath('/Users/example/repos/adhoc/100%.md'), '/Users/example/repos/adhoc/100%.md');
});
