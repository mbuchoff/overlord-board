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

const catalogue = {
  id: 'catalogue', label: 'Catalogue', agents: ['claude', 'codex'], ticket: 'optional',
  titleOptionalWithTicket: true, folder: 'collections/{date}-{ticketTitleSlug}',
  tab: '{ticketTitle}', name: '{ticketOrShortTitle}', task: '{request}{report}',
};
const audit = {
  id: 'audit', label: 'Audit', agents: ['claude', 'codex'], ticket: 'optional',
  defaultTitle: 'Check dimensions', folder: 'workshop/{date}-{titleSlug}',
  withTicket: { folder: '{ticketTitleSlug}', folderMode: 'reuse' },
  tab: '{ticketTitle}', name: 'audit-{ticketOrShortTitle}',
  task: 'Measure the finished pieces. Leave the originals in their trays.\n{request}{report}',
};
const handbook = {
  id: 'handbook', label: 'Handbook', agents: ['claude', 'codex'],
  folder: 'manuals/{date}-{titleSlug}', tab: 'Handbook - {title}', name: 'handbook-{titleSlug}',
  task: '{request}\nPage: {board}\nGuide: {skill}\nTools: {scripts}{report}',
};
const custom = { ...defaults, kinds: [...defaults.kinds, catalogue, audit, handbook, intake], report: '\nReport for {name} to {overlord}.' };
const customPlan = (fields, options = {}) => taskPlan(fields, { ...context, config: custom, ...options });
const workshop = { fleets: [
  { overlord: true, agents: [{ address: 't67' }] },
  { name: 'Pack molds', priority: 1, agents: [] },
] };

test('a catalogue fleet with a ticket gives Claude a dated folder and tells it where to report', () => {
  const plan = customPlan({ kind: 'catalogue', ticket: 'CLAY-14', title: 'Mark the molds', request: 'Draw a line beneath each size.', at: 2 }, { board: workshop });
  assert.deepEqual([plan.agent, plan.cwd, plan.create, plan.tab, plan.name, plan.at], [
    'claude', '/projects/collections/2030-04-09-clay-14-mark-the-molds', true, 'clay-14 - Mark the molds', 'clay-14', 2,
  ]);
  assert.equal(valueOf(plan, '--task'), 'Draw a line beneath each size.\nReport for clay-14 to t67.');
});

test('leaving a catalogue fleet’s name blank or repeating its ticket uses the ticket as the tab label and folder suffix', () => {
  for (const title of ['', 'clay-14', ' CLAY-14 ']) {
    const plan = customPlan({ kind: 'catalogue', ticket: 'CLAY-14', title, request: 'Check the stamps.' });
    assert.deepEqual([plan.cwd, plan.tab, plan.name], ['/projects/collections/2030-04-09-clay-14', 'clay-14', 'clay-14']);
  }
});

test('a named audit with a ticket uses that name in the workspace and tab', () => {
  const plan = customPlan({ kind: 'audit', ticket: 'KILN-9', title: 'Glaze chips', request: 'Check each piece for pinholes.' });
  assert.deepEqual([plan.cwd, plan.tab, plan.name, plan.create], ['/projects/kiln-9-glaze-chips', 'kiln-9 - Glaze chips', 'audit-kiln-9', true]);
});

test('an audit uses the configured name and instructions when the user gives only a ticket and request', () => {
  const plan = customPlan({ kind: 'audit', ticket: 'KILN-9', request: 'Check the square plaques.' }, { board: workshop });
  assert.equal(plan.tab, 'kiln-9 - Check dimensions');
  assert.equal(plan.cwd, '/projects/kiln-9-check-dimensions');
  assert.equal(valueOf(plan, '--task'), 'Measure the finished pieces. Leave the originals in their trays.\nCheck the square plaques.\nReport for audit-kiln-9 to t67.');
});

test('an audit reuses its ticket folder unless another fleet is working there, in which case the plan names that fleet and refuses to start', () => {
  const fields = { kind: 'audit', ticket: 'KILN-9', title: 'Tile rack', request: 'Check the screws.' };
  const folder = '/projects/kiln-9-tile-rack';
  const occupied = (candidate) => candidate === folder;
  assert.equal(customPlan(fields, { occupied }).cwd, folder);
  const board = { fleets: [{ name: 'Tighten the rack', priority: 1, agents: [{ folder }] }] };
  assert.throws(() => customPlan(fields, { board }), /"Tighten the rack" \(#1\) already works there/);
});

test('an audit without a ticket gets its own dated workshop folder', () => {
  const plan = customPlan({ kind: 'audit', title: 'Teapot handles', request: 'Weigh the three samples.' });
  assert.equal(plan.cwd, '/projects/workshop/2030-04-09-teapot-handles');
});

test('an intake with no matching workspace plans a new folder named for its ticket and fleet', () => {
  const plan = customPlan({ kind: 'intake', ticket: 'CLAY-22', title: 'Stoneware order', request: 'Check the weights.' });
  assert.deepEqual([plan.cwd, plan.create, plan.tab, plan.name], ['/projects/clay-22-stoneware-order', true, 'clay-22 - Stoneware order', 'clay-22']);
});

test('an empty request starts the configured intake command without a task argument', () => {
  const kind = { ...intake, task: '{request}' };
  const plan = taskPlan({ kind: 'intake', ticket: 'CLAY-22' }, {
    ...context, config: { ...defaults, kinds: [kind] }, workspaces: ['clay-22-stoneware-order'],
  });
  assert.equal(valueOf(plan, '--command'), '/inventory');
  assert.equal(valueOf(plan, '--resume-script'), '.inventory/continue.sh');
  assert.equal(plan.args.includes('--task'), false);
});

test('a handbook fleet in Codex receives its request, source locations, and report address', () => {
  const sources = { board: '/studio/manual', skill: '/studio/guide.md', scripts: '/studio/tools' };
  const plan = customPlan({ kind: 'handbook', agent: 'codex', title: 'Firing chart', request: 'Record the glaze temperatures.' }, { board: workshop, sources });
  assert.deepEqual([valueOf(plan, '--kind'), plan.cwd, plan.tab, plan.name], [
    'codex', '/projects/manuals/2030-04-09-firing-chart', 'Handbook - Firing chart', 'handbook-firing-chart',
  ]);
  assert.equal(valueOf(plan, '--task'), 'Record the glaze temperatures.\nPage: /studio/manual\nGuide: /studio/guide.md\nTools: /studio/tools\nReport for handbook-firing-chart to t67.');
});

test('New fleet plans a Codex launch only for kinds that support Codex', () => {
  assert.throws(
    () => customPlan({ kind: 'intake', ticket: 'CLAY-22', title: 'Stoneware order', agent: 'codex' }),
    /Choose an agent supported by this kind/,
  );
  const plan = customPlan({ kind: 'catalogue', title: 'Glaze color cards', agent: 'codex', request: 'Make a color index.' });
  assert.equal(valueOf(plan, '--kind'), 'codex');
});

test('New fleet reports what to fix when the name, request, ticket, or priority is invalid', () => {
  const handbookTask = { kind: 'handbook', title: 'Firing chart', request: 'Plot the temperatures.' };
  for (const [fields, message] of [
    [{ ...handbookTask, title: '' }, /Give it a name/],
    [{ ...handbookTask, request: '' }, /Write what the agent should do/],
    [{ ...handbookTask, at: 2 }, /Choose a priority from 1 to 1/],
    [{ ...body, ticket: '' }, /Enter a ticket key/],
    [{ ...body, ticket: 'KILN-NINE' }, /isn't a valid ticket key/],
  ]) {
    assert.throws(() => customPlan(fields), message);
  }
});

test('New fleet places the attachment line after the request for every configured kind', () => {
  const attachment = '/studio/tiles.csv';
  const fixtures = [
    { kind: 'task', title: 'Tile map' },
    { kind: 'catalogue', title: 'Tile map' },
    { kind: 'audit', title: 'Tile map' },
    { kind: 'intake', ticket: 'CLAY-22', title: 'Tile map' },
    { kind: 'handbook', title: 'Tile map' },
  ];
  for (const fields of fixtures) {
    const plan = customPlan({ ...fields, request: 'Count the blue tiles.' }, { attached: [attachment] });
    assert.ok(valueOf(plan, '--task').includes(`Count the blue tiles.\n\nAttached file: ${attachment}`), fields.kind);
  }
});
