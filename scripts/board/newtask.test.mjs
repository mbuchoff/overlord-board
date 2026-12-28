import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from './config.mjs';
import { taskPlan } from './newtask.mjs';

const context = { repos: '/projects', today: '2030-04-09', board: { fleets: [] } };
const defaults = loadConfig('/nonexistent-overlord-config/config.json');
const request = 'Sort the seed catalog by planting season.';
const valueOf = (plan, flag) => plan.args[plan.args.indexOf(flag) + 1];

test('with no config, New fleet plans a dated Task folder and sends the request as written', () => {
  const config = defaults;
  const plan = taskPlan({ kind: 'task', title: ' Seed   catalog ', request }, { ...context, config });
  assert.deepEqual(config.kinds.map((kind) => kind.label), ['Task']);
  assert.equal(plan.cwd, '/projects/tasks/2030-04-09-seed-catalog');
  assert.equal(plan.tab, 'Seed catalog');
  assert.equal(plan.name, 'seed-catalog');
  assert.equal(valueOf(plan, '--task'), request);
});

const intake = {
  id: 'intake', label: 'Intake', ticket: 'required', agents: ['claude'],
  requestOptional: true, folder: '{ticket}-{titleSlug}', folderMode: 'ticket-workspace',
  tab: '{ticketTitle}', name: '{ticket}', task: 'Inventory instructions:\n{request}',
  launch: { command: '/inventory', resumeScript: '.inventory/continue.sh' },
};
const config = { ...defaults, kinds: [intake] };
const body = { kind: 'intake', ticket: 'GARDEN-8', request };

test('a ticket workspace kind reuses the matching folder and sends its configured instructions', () => {
  const plan = taskPlan(body, { ...context, config, workspaces: ['garden-8-spring-sowing'] });
  assert.equal(plan.cwd, '/projects/garden-8-spring-sowing');
  assert.equal(plan.create, false);
  assert.equal(plan.tab, 'garden-8 - spring sowing');
  assert.equal(plan.name, 'garden-8');
  assert.deepEqual(plan.args.slice(9), [
    '--command', '/inventory', '--resume-script', '.inventory/continue.sh', '--task', `Inventory instructions:\n${request}`,
  ]);
});

test('a ticket workspace kind asks for a name when its ticket has no workspace', () => {
  assert.throws(() => taskPlan(body, { ...context, config }), /no workspace for GARDEN-8 yet.*give it a name/);
});

test('a ticket workspace kind rejects a ticket with more than one workspace', () => {
  const workspaces = ['garden-8-greenhouse', 'garden-8-outdoors'];
  assert.throws(() => taskPlan(body, { ...context, config, workspaces }), /garden-8-greenhouse, garden-8-outdoors/);
});

test('a ticket workspace kind points to the fleet already working there', () => {
  const board = { fleets: [{ name: 'Spring sowing', priority: 2, agents: [{ folder: '/projects/garden-8-spring-sowing' }] }] };
  assert.throws(() => taskPlan(body, { ...context, config, board, workspaces: ['garden-8-spring-sowing'] }), /"Spring sowing" \(#2\) already works there/);
});

test('a Task with an occupied folder and agent name gets an available folder and name', () => {
  const board = { fleets: [{ agents: [{ name: 'seed-catalog' }] }] };
  const occupied = (cwd) => cwd === '/projects/tasks/2030-04-09-seed-catalog';
  const plan = taskPlan({ kind: 'task', title: 'Seed catalog', request, agent: 'codex' }, {
    ...context, config: defaults, board, occupied,
  });
  assert.equal(plan.cwd, '/projects/tasks/2030-04-09-seed-catalog-2');
  assert.equal(plan.name, 'seed-catalog-2');
  assert.equal(valueOf(plan, '--kind'), 'codex');
});

test('a task request tells the agent where its attachment was placed', () => {
  const attached = ['/projects/tasks/2030-04-09-seed-catalog/seeds.csv'];
  const plan = taskPlan({ kind: 'task', title: 'Seed catalog', request }, { ...context, config: defaults, attached });
  assert.match(valueOf(plan, '--task'), /\/projects\/tasks\/2030-04-09-seed-catalog\/seeds\.csv/);
});
