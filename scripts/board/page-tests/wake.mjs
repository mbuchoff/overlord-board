import assert from 'node:assert/strict';
import { absent, button, focus, focusButton, hasText, onCard, scenario, see, waitFor } from './browser.mjs';
import { alpha, beta, epoch, lead, unread, woke } from './fixtures.mjs';

const gotIt = (page) => focusButton(page, /Got it/);
const dialog = (page) => page.getByRole('dialog');
const seen = { 'POST /api/seen': {} };
const doSnooze = (page) => focusButton(page, 'Snooze').click();

const catalogRow = (page) => page.locator('tbody[data-fleet="catalog"]');

export const wakeJourneys = [
  ['A snooze dialog leaves the fleet open and asks for a duration', async (ctx, step) => {
    const { page, post } = await scenario(ctx, [alpha(), beta()], { responses: { 'POST /api/snooze': {} } });
    await onCard(page, 'Seed catalog');
    await doSnooze(page);
    await step('the dialog offers duration and no close-while-snoozed option', async () => {
      await see(button(dialog(page), '1 hour'));
      await absent(dialog(page).getByText(/Close it while snoozed/));
    });
    await step('choosing an hour sends only a snooze for that fleet', async () => {
      await button(dialog(page), '1 hour').click();
      assert.deepEqual((await post('/api/snooze'))[0].body, { address: 'catalog-lead', for: '1h' });
      await absent(dialog(page));
    });
  }],
  ['A snooze failure leaves the fleet available and saves no reply mark', async (ctx, step) => {
    const { page, push } = await scenario(ctx, [alpha({ agent: { reply: { kind: 'nothing' } } })], {
      responses: { 'POST /api/snooze': { status: 500, json: { error: 'Snooze did not work.' } } },
    });
    await onCard(page, 'Seed catalog');
    await doSnooze(page);
    await button(dialog(page), '1 hour').click();
    await step('shows the failure in the snooze dialog', () => hasText(dialog(page), 'Snooze did not work.'));
    await button(dialog(page), 'Cancel').click();
    await push([woke(alpha, 'wake-a', { reply: { kind: 'news' } })]);
    await step('a later wake of that unmarked reply says New answer', () => hasText(page.locator('.focus-head'), 'New answer'));
  }],
  ['An acknowledged answer wakes as Snooze ended and stays until Got it', async (ctx, step) => {
    const { page, push, post } = await scenario(ctx, [alpha(unread)], { responses: seen });
    await onCard(page, 'Seed catalog');
    await gotIt(page).click();
    await post('/api/seen');
    await push([{ ...alpha(), snooze: { name: 'Seed catalog', until: epoch + 60000 } }]);
    await absent(page.locator('.focus-head'));
    await push([woke(alpha, 'wake-a')]);
    await step('first wake says Snooze ended and offers Got it', async () => {
      await onCard(page, 'Seed catalog');
      await hasText(page.locator('.focus-head'), 'Snooze ended');
      await see(gotIt(page));
      await absent(focusButton(page, "Didn't need me"));
    });
    await step('opening the terminal and reloading retain the reminder', async () => {
      await push([woke(alpha, 'wake-a', { unseen: false, snooze_ended: false })]);
      await page.reload();
      await onCard(page, 'Seed catalog');
      await hasText(page.locator('.focus-head'), 'Snooze ended');
      await see(gotIt(page));
    });
    await step('Got it leads back to Nothing running', async () => {
      await gotIt(page).click();
      await hasText(page.locator('.focus-head'), 'Nothing running');
      await absent(gotIt(page));
    });
  }],
  ['A second wake recognizes a Got it mark from an earlier wake', async (ctx, step) => {
    const { page, push, post } = await scenario(ctx, [woke(alpha, 'wake-a')], { responses: seen });
    await step('an unmarked answer first wakes as New answer', () => hasText(page.locator('.focus-head'), 'New answer'));
    await gotIt(page).click();
    await post('/api/seen');
    await push([woke(alpha, 'wake-b')]);
    await step('same answer wakes again as Snooze ended', () => hasText(page.locator('.focus-head'), 'Snooze ended'));
    await push([woke(alpha, 'wake-c', { at: epoch - 60000, text: 'A newer seed list is ready.' })]);
    await step('a newer answer wakes as New answer', () => hasText(page.locator('.focus-head'), 'New answer'));
  }],
  ['Two open tabs retain both acknowledgments when the first fleet wakes', async (ctx, step) => {
    const first = await scenario(ctx, [alpha(unread)], { responses: seen });
    const second = await scenario(ctx, [beta(unread)], { responses: seen });
    await see(gotIt(first.page));
    await see(gotIt(second.page));
    await gotIt(first.page).click();
    await first.post('/api/seen');
    await gotIt(second.page).click();
    await second.post('/api/seen');
    await step('first fleet still says Snooze ended after the second tab acknowledged another fleet', async () => {
      await first.push([woke(alpha, 'wake-a')]);
      await first.page.reload();
      await hasText(first.page.locator('.focus-head'), 'Snooze ended');
    });
  }],
  ['Successful snooze marks the previously read reply from when the dialog opened', async (ctx, step) => {
    const { page, push, post, state } = await scenario(ctx, [alpha({ agent: { reply: { kind: 'nothing' } } })], {
      responses: { 'POST /api/snooze': {} },
    });
    await onCard(page, 'Seed catalog');
    await doSnooze(page);
    await see(button(dialog(page), '1 hour'));
    await push([alpha({ agent: { at: epoch - 60000, text: 'A new seed list arrived.', unseen: true } })]);
    await button(dialog(page), '1 hour').click();
    await post('/api/snooze');
    await absent(dialog(page));
    await step('the original reply wakes with Snooze ended without marking Herdr seen', async () => {
      assert.equal(state.posts.some(({ path }) => path === '/api/seen'), false);
      await push([woke(alpha, 'wake-a')]);
      await hasText(page.locator('.focus-head'), 'Snooze ended');
    });
  }],
];

wakeJourneys.push(['Snoozing from a filtered table remembers the read reply on the hidden lead', async (ctx, step) => {
  const first = lead('catalog-lead');
  const second = lead('packet-lead', { state: 'idle' });
  const { page, push, post } = await scenario(ctx, [alpha({ agents: [first, second] })], {
    route: '#/', responses: { 'POST /api/snooze': {} },
  });
  await button(page.getByRole('group', { name: 'State' }), /^done /).click();
  await button(catalogRow(page), 'Expand Seed catalog').click();
  await absent(catalogRow(page).getByText('packet-lead', { exact: true }));
  await button(catalogRow(page), 'Snooze').click();
  await button(dialog(page), '1 hour').click();
  await post('/api/snooze');
  await absent(dialog(page));
  await step('the filtered lead wakes with Snooze ended for the read reply', async () => {
    await push([alpha({ agents: [first, { ...second, state: 'done', unseen: true, wake_id: 'packet-wake', woke_turn: second.turn }] })]);
    await hasText(catalogRow(page), 'Snooze ended');
    await hasText(catalogRow(page), 'packet-lead');
  });
}]);

wakeJourneys.push(['A local mark failure after Snooze does not invite a second snooze', async (ctx, step) => {
  const { page, post } = await scenario(ctx, [alpha()], { responses: { 'POST /api/snooze': {} } });
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'overlord-board.answered') throw new Error('Storage is unavailable.');
      return save.call(this, key, value);
    };
  });
  await doSnooze(page);
  await button(dialog(page), '1 hour').click();
  await step('the committed Snooze closes the dialog after the mark fails', async () => {
    assert.equal((await post('/api/snooze')).length, 1);
    await absent(dialog(page));
  });
}]);

wakeJourneys.push(['A wake already seen in Herdr still offers the browser reminder', async (ctx, step) => {
  const { page, push, post } = await scenario(ctx, [alpha(unread)], { responses: seen });
  await gotIt(page).click();
  await post('/api/seen');
  await hasText(page.locator('.focus-head'), 'Nothing running');
  await push([{ ...alpha(), snooze: { name: 'Seed catalog', until: epoch + 60000 } }]);
  await absent(page.locator('.focus-head'));
  await push([woke(alpha, 'seen-before-board', { unseen: false, snooze_ended: false })]);
  await step('the first page event with the new wake ID still says Snooze ended', async () => {
    await hasText(page.locator('.focus-head'), 'Snooze ended');
    await see(gotIt(page));
  });
}]);

wakeJourneys.push(['An older acknowledgment outside the most recent 200 wakes as New answer', async (ctx, step) => {
  const { page, push, post, reloadWith } = await scenario(ctx, [alpha(unread)], { responses: seen });
  await gotIt(page).click();
  await post('/api/seen');
  await hasText(page.locator('.focus-head'), 'Nothing running');
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('overlord-board.answered')) ?? []).length === 1);
  await page.evaluate(() => {
    const name = 'overlord-board.answered';
    const marks = JSON.parse(localStorage.getItem(name));
    localStorage.setItem(name, JSON.stringify([...marks, ...Array.from({ length: 199 }, (_, i) => 'other-' + i)]));
  });
  await push([beta(unread)]);
  await onCard(page, 'Orchard map');
  await page.clock.fastForward(700);
  const secondSeen = page.waitForResponse((response) => response.url().endsWith('/api/seen'));
  await gotIt(page).click();
  await (await secondSeen).finished();
  await hasText(page.locator('.focus-head'), 'Nothing running');
  await page.waitForFunction(() => {
    const marks = JSON.parse(localStorage.getItem('overlord-board.answered') ?? '[]');
    return marks.length === 200 && marks.at(-1)?.startsWith('orchard-lead@') &&
      !marks.some((mark) => mark.startsWith('catalog-lead@'));
  });
  await reloadWith([woke(alpha, 'wake-after-limit')]);
  await step('an evicted mark has no effect on the next wake label', async () => {
    await hasText(page.locator('.focus-head'), 'New answer');
    await see(gotIt(page));
  });
}]);

wakeJourneys.push(['Snooze ended appears in Needs you, the table and the fleet page', async (ctx, step) => {
  const { page } = await scenario(ctx, [woke(alpha, 'catalog-morning')], {
    route: '#/',
    preferences: { 'overlord-board.answered': JSON.stringify(['catalog-lead@' + (epoch - 180000)]) },
  });
  const row = page.locator('tbody[data-fleet="catalog"]');
  const list = page.getByRole('dialog', { name: 'Needs you' });
  await step('each view shows the wake label for the previously acknowledged reply', async () => {
    await see(row.getByText('Snooze ended', { exact: true }));
    await page.locator('.needs-count').click();
    const entry = list.locator('.need').filter({ hasText: 'Seed catalog' });
    await see(entry.getByText('Snooze ended', { exact: true }));
    await see(button(entry, /Got it/));
    await entry.getByRole('link', { name: 'Open' }).click();
    await see(page.getByRole('main').getByText('Snooze ended', { exact: true }));
  });
}]);

wakeJourneys.push(['An open question remains Question when a previously acknowledged reply wakes', async (ctx, step) => {
  const { page } = await scenario(ctx, [woke(alpha, 'catalog-question', {
    reply: { text: 'The seed list is ready.\n\nShould I order the beans?' },
  })], {
    preferences: { 'overlord-board.answered': JSON.stringify(['catalog-lead@' + (epoch - 180000)]) },
  });
  await step('the card still asks the question and offers Got it', async () => {
    await see(page.locator('.focus-head').getByText('Question', { exact: true }));
    await hasText(focus(page), 'Should I order the beans?');
    await see(gotIt(page));
  });
}]);

wakeJourneys.push(['Got it clears the wake badge, the row highlight and the new answer count', async (ctx, step) => {
  const fleet = woke(alpha, 'catalog-morning');
  const { page, push } = await scenario(ctx, [fleet], { route: '#/', responses: seen });
  const row = page.locator('tbody[data-fleet="catalog"]');
  await see(row.getByText('New answer', { exact: true }));
  await page.locator('.needs-count').click();
  const panel = page.getByRole('dialog', { name: 'Needs you' });
  const entry = panel.locator('.need').filter({ hasText: 'Seed catalog' });
  const acknowledged = page.waitForResponse((response) => response.url().endsWith('/api/seen'));
  await button(entry, /Got it/).click();
  await (await acknowledged).finished();
  await push([woke(alpha, 'catalog-morning', { unseen: false })]);
  await step('the historical wake no longer counts as new', async () => {
    await hasText(entry, 'Nothing running');
    await absent(row.getByText('New answer', { exact: true }));
    await absent(row.locator('[class*="0_var(--info)"]'));
    await hasText(page.locator('.lede'), /0\s*new for you/);
  });
}]);

for (const atLimit of [false, true]) wakeJourneys.push(['Two queued acknowledgments survive reload' + (atLimit ? ' with 200 existing marks' : ''), async (ctx, step) => {
  const key = 'overlord-board.answered';
  const initial = atLimit ? Array.from({ length: 200 }, (_, i) => 'earlier-' + i) : [];
  const first = await scenario(ctx, [alpha(unread)], { responses: seen, preferences: { [key]: JSON.stringify(initial) } });
  const second = await scenario(ctx, [beta(unread)], { responses: seen });
  for (const { page } of [first, second]) await page.evaluate((key) => {
    const save = Storage.prototype.setItem;
    window.ackWrites = 0;
    Storage.prototype.setItem = function (item, value) {
      if (item === key) window.ackWrites++;
      return save.call(this, item, value);
    };
  }, key);
  await first.page.evaluate((lock) => {
    window.heldAck = navigator.locks.request(lock, () => new Promise((resolve) => { window.releaseAck = resolve; }));
  }, key);
  await waitFor(() => first.page.evaluate(() => Boolean(window.releaseAck)), Boolean, 'the held lock');
  await Promise.all([gotIt(first.page).click(), gotIt(second.page).click()]);
  await waitFor(() => first.page.evaluate(async (lock) =>
    (await navigator.locks.query()).pending.filter(({ name }) => name === lock).length, key), (n) => n === 2, 'both queued writes');
  await first.page.evaluate(() => { window.releaseAck(); });
  const read = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), key);
  const exact = (found) => {
    const expected = [...initial.slice(initial.length ? 2 : 0), 'catalog-lead@' + (epoch - 180000), 'orchard-lead@' + (epoch - 180000)];
    return JSON.stringify([...found].sort()) === JSON.stringify(expected.sort());
  };
  await step('each tab retains both marks before and after reload without a write loop', async () => {
    for (const { page } of [first, second]) {
      await waitFor(() => read(page), exact, 'both exact marks and the newest 200');
      await hasText(page.locator('.focus-head'), 'Nothing running');
    }
    const counts = await Promise.all([first, second].map(({ page }) => page.evaluate(() => window.ackWrites)));
    assert(counts.reduce((sum, n) => sum + n, 0) <= 3, JSON.stringify(counts));
    for (const { page } of [first, second]) {
      await page.reload();
      await hasText(page.locator('.focus-head'), 'Nothing running');
      assert(exact(await read(page)));
    }
  });
}]);
