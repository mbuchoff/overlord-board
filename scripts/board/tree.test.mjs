import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentTree } from './web/src/tree.js';

// Each node as [address, what it is, its children].
const shape = (nodes) => nodes.map((n) => [n.address, n.kind, shape(n.children)]);

test("a fleet's tree has its lead at the top and each worker under the terminal that started it, however deep", () => {
  const fleet = {
    agents: [{ address: 't2', parent: null }],
    worker_rows: [{ address: 't3', parent: 't2' }, { address: 't6', parent: 't3' }, { address: 't7', parent: 't2' }],
  };
  assert.deepEqual(shape(agentTree(fleet)), [['t2', 'lead', [['t3', 'worker', [['t6', 'worker', []]]], ['t7', 'worker', []]]]]);
});

test('two leads side by side in one tab are peers at the top, with a pane nobody in the fleet started beside them', () => {
  const fleet = {
    agents: [{ address: 't1h8', parent: null }, { address: 't1h2', parent: null }],
    worker_rows: [{ address: 't1fr', parent: null }, { address: 't9', parent: 't1h2' }],
  };
  assert.deepEqual(shape(agentTree(fleet)), [
    ['t1h8', 'lead', []],
    ['t1h2', 'lead', [['t9', 'worker', []]]],
    ['t1fr', 'pane', []],
  ]);
});
