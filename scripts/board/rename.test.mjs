import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRename } from './web/src/format.js';

const fleet = (fields = {}) => ({ id: 'tb2', priority: 2, name: 'fleet 2', snooze: null, agents: [{ address: 't1b2' }], ...fields });

test('a fleet in a tab of its own can be renamed, snoozed or not', () => {
  assert.equal(canRename(fleet()), true);
  assert.equal(canRename(fleet({ snooze: { name: 'fleet 2', until: 1 } })), true);
});

test("the overlord's fleet, agents outside any tab and a suspended fleet can't be renamed", () => {
  assert.equal(canRename(fleet({ overlord: true })), false);
  assert.equal(canRename(fleet({ id: null })), false);
  assert.equal(canRename(fleet({ suspended: { priority: 2, wake: null } })), false);
  assert.equal(canRename(undefined), false);
});
