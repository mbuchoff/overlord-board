import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readSnooze, snoozedName } from './snooze.mjs';
import { scratchHerdr } from './test-fixtures/scratch-herdr.mjs';

// The shell commands use the macOS lockf utility and BSD date.
const macOS = { skip: process.platform !== 'darwin' };

test('Wake now clears the snooze and marks every lead at its own turn', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.update((state) => {
    state.terminals[1].labels['herdr.seen'] = '5';
    for (const lead of state.terminals.slice(1, 3)) {
      lead.labels['overlord.woke'] = '4';
      lead.labels['overlord.wake_id'] = 'earlier-wake';
    }
  });
  await rig.shell('snooze', 'catalog-a', '--indefinitely');
  const snoozed = rig.store().terminals.slice(1, 3);
  assert(snoozed.every(({ labels }) => !labels['overlord.woke'] && !labels['overlord.wake_id']));
  const first = await rig.shell('wake', 'catalog-a');
  assert.equal(first.tab, 'Seed catalog');
  assert.equal(first.woke, true);
  const [a, b] = rig.store().terminals.slice(1, 3).map(({ labels }) => labels);
  assert.equal(a['overlord.woke'], '5');
  assert.equal(a['herdr.seen'], '4');
  assert.equal(b['overlord.woke'], '0');
  assert.equal(b['overlord.unseen'], '1');
  assert.equal(b['herdr.seen'], undefined);
  assert(a['overlord.wake_id']);
  assert.equal(a['overlord.wake_id'], b['overlord.wake_id']);
  await rig.shell('snooze', 'catalog-a', '--indefinitely');
  await rig.shell('wake', 'catalog-a');
  assert.notEqual(rig.store().terminals[1].labels['overlord.wake_id'], a['overlord.wake_id']);
});

const checkNew = (rig, result, waking) => {
  const leads = rig.store().terminals.filter(({ address }) => result.leads.includes(address));
  assert.equal(leads.length, 2);
  assert.equal(leads[0].labels['overlord.unseen'], '1');
  assert.equal(leads[1].labels['overlord.unseen'], waking ? '1' : undefined);
  for (const { labels } of leads) assert.equal(labels['overlord.woke'], waking ? '0' : undefined);
  if (waking) {
    assert(leads[0].labels['overlord.wake_id']);
    assert.equal(leads[0].labels['overlord.wake_id'], leads[1].labels['overlord.wake_id']);
  } else assert(leads.every(({ labels }) => !labels['overlord.wake_id']));
};

test('Timed Resume requires a due record by exact ID and marks both reopened leads', macOS, async (context) => {
  const rig = scratchHerdr(context);
  const due = rig.addRecord('due', Date.now() - 1000, { name: 'fern-survey' });
  rig.addRecord('early', Date.now() + 3600000, { name: 'Waiting to open' });
  rig.addRecord('indefinite', null, { name: 'Waiting indefinitely' });
  for (const key of ['early', 'indefinite']) {
    await assert.rejects(rig.shell('resume', key, '--wake'));
    assert.equal(rig.store().totalOpens, 0);
  }
  await assert.rejects(rig.shell('resume', due.name, '--wake'), undefined, 'timed resume must reject a display name');
  const result = await rig.shell('resume', 'due', '--wake');
  checkNew(rig, result, true);
  assert(!existsSync(join(rig.suspended, 'due.json')));
});

test('A failed timed reopen retains the exact suspended record for retry', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.addRecord('due', Date.now() - 1000);
  rig.update((state) => { state.failRun = true; });
  await assert.rejects(rig.shell('resume', 'due', '--wake'), /fixture refused/i);
  assert(existsSync(join(rig.suspended, 'due.json')));
  assert.equal(rig.store().totalOpens, 0);
  rig.update((state) => { state.failRun = false; });
  checkNew(rig, await rig.shell('resume', 'due', '--wake'), true);
});

test('If the second lead fails to reopen, Resume closes the first and keeps the suspension for retry', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.addRecord('due', Date.now() - 1000);
  rig.update((state) => { state.failOpenAt = 2; });
  await assert.rejects(rig.shell('resume', 'due', '--wake'), /fixture refused/i);

  assert.equal(rig.store().totalOpens, 1);
  assert(!rig.store().terminals.some(({ address }) => address.startsWith('opened-')));
  assert(existsSync(join(rig.suspended, 'due.json')));

  rig.update((state) => { delete state.failOpenAt; });
  const resumed = await rig.shell('resume', 'due', '--wake');
  checkNew(rig, resumed, true);
});

test('Timed Resume and Forget are refused while a manual Resume is opening the fleet', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.addRecord('due', Date.now() - 1000);
  const pause = rig.hold('run');
  const resume = rig.shell('resume', 'Fern survey');
  try {
    await pause.entered();
    await assert.rejects(rig.shell('resume', 'due', '--wake'), /operation is in progress/);
    await assert.rejects(rig.shell('forget', 'due'), /operation is in progress/);
    assert(existsSync(join(rig.suspended, 'due.json')));
  } finally {
    pause.release();
    checkNew(rig, await resume, false);
  }
  assert.equal(rig.store().totalOpens, 2);
});

test('A suspension cannot be resumed or forgotten while its original fleet is closing', macOS, async (context) => {
  const rig = scratchHerdr(context);
  const pause = rig.hold('kill');
  const suspend = rig.shell('suspend', 'catalog-a');
  try {
    await pause.entered();
    await assert.rejects(rig.shell('resume', 'Seed catalog'), /operation is in progress/);
    await assert.rejects(rig.shell('forget', 'catalog'), /operation is in progress/);
    assert.equal(rig.store().totalOpens, 0);
  } finally {
    pause.release();
    await suspend;
  }
});

test('A partial suspension keeps both conversations and blocks Resume while an old lead survives', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.update((state) => { state.failKill = 'catalog-b'; });
  await assert.rejects(rig.shell('suspend', 'catalog-a'), (error) =>
    error.code === 5 && JSON.parse(error.stdout).still_running.includes('catalog-b'));
  const record = JSON.parse(readFileSync(join(rig.suspended, 'catalog.json'), 'utf8'));
  assert.deepEqual(record.leads.map(({ address }) => address), ['catalog-a', 'catalog-b']);
  await assert.rejects(rig.shell('resume', 'catalog'), /surviving terminals/);
  assert.equal(rig.store().totalOpens, 0);
});

test('Resume cannot launch a duplicate when rollback leaves a lead running', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.addRecord('due', Date.now() - 1000);
  rig.update((state) => { state.failOpenAt = 2; state.failKill = 'opened-1'; });
  await assert.rejects(rig.shell('resume', 'due', '--wake'), /fixture refused/i);
  assert(rig.store().terminals.some(({ address }) => address === 'opened-1'));
  await assert.rejects(rig.shell('resume', 'due', '--wake'), /previous resume left a fleet running/);
  assert.equal(rig.store().totalOpens, 1);
});

test('Resume reports the committed placement without another layout read', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.addRecord('fern', null);
  rig.update((state) => { state.failLayoutAfterPlacement = true; });
  const resumed = await rig.shell('resume', 'fern');
  checkNew(rig, resumed, false);
  assert.equal(resumed.tab, 'Fern survey');
  assert(rig.store().failLayout);
  assert(!existsSync(join(rig.suspended, 'fern.json')));
});

test('Timed Resume reports the committed placement after an unrelated layout change', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.addRecord('fern', Date.now() - 1000);
  rig.update((state) => { state.renameAfterWrite = true; });
  const resumed = await rig.shell('resume', 'fern', '--wake');
  checkNew(rig, resumed, true);
  assert.equal(resumed.tab, 'Fern survey');
  assert.equal(rig.store().layout.spaces[0].tabs.find(({ id }) => id === 'peer').name, 'Orchard notes');
  assert(!existsSync(join(rig.suspended, 'fern.json')));
});

for (const receipt of ['missing', 'malformed']) {
  test(`A ${receipt} layout receipt keeps the suspension and its provisional fleet`, macOS, async (context) => {
    const rig = scratchHerdr(context);
    rig.addRecord('fern', Date.now() - 1000);
    rig.update((state) => { state.placementReceipt = receipt; });
    await assert.rejects(rig.shell('resume', 'fern', '--wake'), /placement could not be confirmed/);
    assert(!rig.store().layout.spaces[0].tabs.some(({ name }) => name === 'Fern survey'));
    assert(existsSync(join(rig.suspended, 'fern.json')));
    await assert.rejects(rig.shell('resume', 'fern', '--wake'), /placement could not be confirmed/);
    assert.equal(rig.store().totalOpens, 2);
    assert.equal(rig.store().terminals.filter(({ address }) => address.startsWith('opened-')).length, 2);
  });
}

test('A rejected Resume placement rolls back its leads and can be retried', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.addRecord('fern', Date.now() - 1000);
  rig.update((state) => { state.placementReceipt = 'rejected'; });
  await assert.rejects(rig.shell('resume', 'fern', '--wake'), /kept for retry/);
  assert(!rig.store().terminals.some(({ address }) => address.startsWith('opened-')));
  rig.update((state) => { delete state.placementReceipt; });
  checkNew(rig, await rig.shell('resume', 'fern', '--wake'), true);
});

test('Wake retains the fresh labels when Herdr applies the title and disconnects', macOS, async (context) => {
  for (const unavailableAfterWrite of [false, true]) {
    const rig = scratchHerdr(context);
    rig.update((state) => {
      state.layout.spaces[0].tabs[1].name = '...Seed catalog';
      state.placementReceipt = 'applied-but-disconnected';
      state.unavailableAfterWrite = unavailableAfterWrite;
    });
    const wake = rig.shell('wake', 'catalog-a');
    if (unavailableAfterWrite) await assert.rejects(wake, /could not confirm the layout write/);
    else assert.equal((await wake).tab, 'Seed catalog');
    assert.equal(rig.store().layout.spaces[0].tabs[1].name, 'Seed catalog');
    const [first, second] = rig.store().terminals.slice(1, 3).map(({ labels }) => labels['overlord.wake_id']);
    assert(first);
    assert.equal(first, second);
  }
});

test('A Suspend failure before retirement begins allows a later retry', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.update((state) => { state.failRetireLookup = true; });
  await assert.rejects(rig.shell('suspend', 'catalog-a'), /no live terminal/);
  assert(!existsSync(join(rig.suspended, 'catalog.json')));
  assert.equal((await rig.shell('suspend', 'catalog-a')).id, 'catalog');
});

for (const timed of [false, true]) {
  test(`${timed ? 'Timed' : 'Manual'} Resume waits for the original fleet to close after an interrupted Suspend`, macOS, async (context) => {
    const rig = scratchHerdr(context);
    const record = rig.addRecord('catalog', Date.now() - 1000);
    const file = join(rig.suspended, 'catalog.json');
    record.recovery = timed ? { phase: 'preparing', closing: ['catalog-a', 'catalog-b', 'catalog-worker'] } : { phase: 'preparing' };
    writeFileSync(file, JSON.stringify(record));
    const resume = () => timed ? rig.shell('resume', 'catalog', '--wake') : rig.shell('resume', record.name);
    await assert.rejects(resume(), /original fleet did not close completely/);
    assert.equal(rig.store().totalOpens, 0);
    rig.update((state) => {
      state.terminals = state.terminals.filter(({ address }) => !['catalog-a', 'catalog-b'].includes(address));
    });
    await assert.rejects(resume(), timed ? /original fleet did not close completely/ : /original tab is still open/);
    assert.equal(rig.store().totalOpens, 0);
    rig.update((state) => {
      state.terminals = state.terminals.filter(({ address }) => address !== 'catalog-worker');
      const space = state.layout.spaces[0];
      space.tabs = space.tabs.filter(({ id }) => id !== 'catalog');
    });
    checkNew(rig, await resume(), timed);
    assert(!existsSync(file));
  });
}

test('Resume --wake opens the due fleet even if another saved suspension contains invalid data', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.addRecord('fern', Date.now() - 1000);
  writeFileSync(join(rig.suspended, 'unrelated.json'), 'invalid JSON');
  checkNew(rig, await rig.shell('resume', 'fern', '--wake'), true);
});

test('Suspend reports an error if that fleet’s saved suspension cannot be read and leaves it running', macOS, async (context) => {
  const rig = scratchHerdr(context);
  mkdirSync(join(rig.suspended, 'catalog.json'));
  await assert.rejects(rig.shell('suspend', 'catalog-a'), /could not check for an existing suspension record/);
  assert(rig.store().terminals.some(({ address }) => address === 'catalog-a'));
});

test('The timer keeps a newer snooze when the tab name changes before or during Wake', macOS, async (context) => {
  const due = snoozedName('Seed catalog', Date.now() - 120_000);
  for (const whileMarking of [false, true]) {
    const rig = scratchHerdr(context);
    rig.update((state) => {
      state.layout.spaces[0].tabs[1].name = whileMarking ? due : '...Seed catalog';
      state.extendWakeOnLabel = whileMarking;
    });
    const original = rig.store().terminals.map(({ labels }) => labels);
    await assert.rejects(rig.shell('wake', 'catalog-a', '--if-snoozed', due));
    assert.equal(rig.store().layout.spaces[0].tabs[1].name, '...Seed catalog');
    assert.deepEqual(rig.store().terminals.map(({ labels }) => labels), original);
  }
});

test('The timer wakes the selected due snooze and marks every lead', macOS, async (context) => {
  const rig = scratchHerdr(context);
  const due = snoozedName('Seed catalog', Date.now() - 120_000);
  rig.update((state) => { state.layout.spaces[0].tabs[1].name = due; });
  const result = await rig.shell('wake', 'catalog-a', '--if-snoozed', due);
  assert.equal(result.tab, 'Seed catalog');
  const [a, b] = rig.store().terminals.slice(1, 3).map(({ labels }) => labels['overlord.wake_id']);
  assert(a);
  assert.equal(a, b);
});

test('Wake leaves the fleet snoozed if layout, a lead lookup or a label fails', macOS, async (context) => {
  for (const change of [{ failLayout: true }, { failGet: 'catalog-b' }, { failLabel: 'catalog-b' }]) {
    const rig = scratchHerdr(context);
    rig.update((state) => {
      state.layout.spaces[0].tabs[1].name = '...Seed catalog';
      state.terminals[1].labels['herdr.seen'] = '5';
      state.terminals[1].labels['overlord.wake_id'] = 'previous-wake';
      Object.assign(state, change);
    });
    const original = rig.store().terminals.map(({ labels }) => labels);
    await assert.rejects(rig.shell('wake', 'catalog-a'));
    assert.equal(rig.store().layout.spaces[0].tabs[1].name, '...Seed catalog');
    assert.deepEqual(rig.store().terminals.map(({ labels }) => labels), original);
  }
});

test('Plain Resume and Recently closed reopen keep unread state without a wake mark', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.addRecord('early', Date.now() + 3600000, { name: 'Waiting to open' });
  rig.addRecord('closed', null, { closed: true });
  checkNew(rig, await rig.shell('resume', 'early'), false);
  checkNew(rig, await rig.shell('reopen', 'closed'), false);
});

test('A failed ordinary Reopen leaves an already started lead running', macOS, async (context) => {
  const rig = scratchHerdr(context);
  const saved = rig.addRecord('closed', null, { closed: true });
  rig.update((state) => { state.failOpenAt = 2; });
  await assert.rejects(rig.shell('reopen', 'closed'), /fixture refused/i);
  assert(rig.store().terminals.some(({ address }) => address === 'opened-1'));
  assert.deepEqual(JSON.parse(readFileSync(join(rig.env.OVERLORD_CLOSED_DIR, 'closed.json'), 'utf8')), saved);
});

for (const command of ['suspend', 'restart']) {
  test(command + ' ends only the chosen fleet and its own worker in a shared folder', macOS, async (context) => {
    const rig = scratchHerdr(context);
    if (command === 'restart') rig.update((state) => { state.persistentEvents = true; });
    const result = await rig.shell(command, 'catalog-a');
    const state = rig.store();
    const survivors = state.terminals.map(({ address }) => address);
    assert(survivors.includes('peer'), 'the other fleet must remain open');
    assert(survivors.includes('peer-worker'), 'the other fleet’s hidden worker must stay up');
    assert(!survivors.includes('catalog-worker'), 'the chosen fleet’s hidden worker must end');
    assert(!survivors.includes('catalog-a') && !survivors.includes('catalog-b'));
    assert.deepEqual(state.containers, ['garden-42-preview']);
    if (command === 'restart') checkNew(rig, result, false);
  });
}

test('Suspend checks for new work before closing the fleet', macOS, async (context) => {
  const busy = scratchHerdr(context);
  busy.update((state) => { state.lateLead = { status: { app: 'claude-code', state: 'working' } }; });
  await assert.rejects(busy.shell('suspend', 'catalog-a'), /started working/);
  assert(busy.store().terminals.some(({ address }) => address === 'catalog-b'));
  assert(!existsSync(join(busy.suspended, 'catalog.json')));
});

test('Rename and Snooze preserve the name and the committed deadline in either order', macOS, async (context) => {
  for (const renameFirst of [true, false]) {
    const rig = scratchHerdr(context);
    const rename = () => rig.shell('rename', 'catalog-a', 'New seed list');
    if (renameFirst) await rename();
    const snoozed = await rig.shell('snooze', 'catalog-a', '--for', '3h');
    if (!renameFirst) await rename();
    const final = rig.store().layout.spaces[0].tabs.find(({ id }) => id === 'catalog').name;
    assert.deepEqual(readSnooze(final), { name: 'New seed list', until: readSnooze(snoozed.tab).until });
  }
});

test('If the lead moves to another fleet during Snooze, the command reports an error and keeps both tab names', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.update((state) => { state.moveLeadOnPlacement = true; });
  await assert.rejects(rig.shell('snooze', 'catalog-a', '--indefinitely'), /tab or its title changed/);
  assert.deepEqual(rig.store().layout.spaces[0].tabs.map(({ name }) => name), ['Manager', 'Seed catalog', 'Orchard map']);
});

test('Snooze reports success after renaming the tab even if Herdr refuses to clear the lead’s earlier wake label', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.update((state) => {
    state.failLabel = 'catalog-b';
    state.terminals.find(({ address }) => address === 'catalog-b').labels['overlord.wake_id'] = 'earlier-wake';
  });
  const result = await rig.shell('snooze', 'catalog-b', '--indefinitely');
  assert.equal(result.tab, '...Seed catalog');
  assert.equal(rig.store().layout.spaces[0].tabs[1].name, result.tab);
  assert.equal(rig.store().terminals.find(({ address }) => address === 'catalog-b').labels['overlord.wake_id'], 'earlier-wake');
});

test('Snooze commits even when a nonlead pane cannot be read', macOS, async (context) => {
  const rig = scratchHerdr(context);
  rig.update((state) => {
    state.layout.spaces[0].tabs[1].root.children.push({ content: { terminal: 'catalog-worker' } });
    state.failGet = 'catalog-worker';
  });
  const result = await rig.shell('snooze', 'catalog-a', '--indefinitely');
  assert.equal(result.tab, '...Seed catalog');
  assert(rig.store().terminals.some(({ address }) => address === 'catalog-worker'));
});
