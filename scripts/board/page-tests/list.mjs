import assert from 'node:assert/strict';
import { button, focus, hasText, onCard, scenario, see, waitFor } from './browser.mjs';
import { alpha, beta, gamma, jobs, lead, six, status, unread, urgent } from './fixtures.mjs';

const list = (page) => page.getByRole('dialog', { name: 'Needs you' });
const row = (page, id) => page.locator('tbody[data-fleet="' + id + '"]');
const readNames = (page) => list(page).locator('.need-fleet').allTextContents().then((names) => names.map((name) => name.replace(/^#\d+\s*/, '').trim()));

export const listJourneys = [];

for (const ai of ['on', 'off']) {
  for (const progress of ['on', 'off']) {
    listJourneys.push(['Needs you agrees across views with AI ' + ai + ' and Hide progress updates ' + progress, async (ctx, step) => {
      const { page } = await scenario(ctx, six, {
        route: '#/', data: { jobs },
        preferences: { 'overlord-board.ai-status': ai, 'overlord-board.hide-needless': progress },
      });
      await step('top bar and browser title both count three', async () => {
        await hasText(page.locator('.needs-count'), /\b3\b/);
        await waitFor(() => page.title(), (title) => title.startsWith('(3)'), 'title to start with (3)');
      });
      await step('dropdown lists the three quiet fleets in priority order', async () => {
        await page.locator('.needs-count').click();
        await see(list(page));
        assert.deepEqual(await readNames(page), ['Seed catalog', 'Pond pump', 'Compost notes']);
        await hasText(list(page).locator('.need-summary'), '3 with nothing running');
      });
      await step('quiet fleet page and table show its bell, which cannot take it off', async () => {
        await page.goto('#/');
        await see(row(page, 'catalog').getByRole('img', { name: /Needs you|Nothing running/i }));
        await page.goto('#/fleet/catalog');
        await see(button(page, 'In Needs you'));
        assert.equal(await page.getByRole('button', { name: /Take .* off Needs you/ }).count(), 0);
      });
      await step('focus reports three and starts on the first quiet fleet', async () => {
        await page.goto('#/focus');
        await hasText(focus(page).locator('header'), '3 need you');
        await onCard(page, 'Seed catalog');
      });
    }]);
  }
}

listJourneys.push(['A fleet waiting for another fleet stays listed as the other fleet changes status', async (ctx, step) => {
  const waiting = gamma({ standing: status('waiting', 'orchard') });
  const settings = { route: '#/', preferences: { 'overlord-board.ai-status': 'on' } };
  const { page, push } = await scenario(ctx, [waiting, beta({ agent: { state: 'working' }, standing: status('working') })], settings);
  const spinner = row(page, 'compost').getByRole('img', { name: /Working|Waiting for work/i });
  await step('a dependency that is working keeps the table spinner turning', () => see(spinner));
  for (const [mode, other] of [
    ['working', null],
    ['waiting for a person', beta({ standing: status('person') })],
    ['waiting for the user', beta({ ...unread, standing: status('user') })],
    ['finished', beta({ standing: status('finished') })],
  ]) {
    if (other) await push([waiting, other]);
    if (other) await step('spinner stops when dependency is ' + mode, () => spinner.waitFor({ state: 'hidden' }));
    await step('waiting fleet is on Needs you with dependency ' + mode, async () => {
      await page.locator('.needs-count').click();
      await hasText(list(page).locator('.need').filter({ hasText: 'Compost notes' }), 'Nothing running');
      await page.locator('.needs-count').click();
    });
  }
}]);

listJourneys.push(['A quiet entry goes away when the board learns of a live watcher', async (ctx, step) => {
  const { page, push } = await scenario(ctx, [alpha({ standing: null }), beta({ ...unread, ...urgent })], { route: '#/' });
  await page.locator('.needs-count').click();
  const entry = list(page).locator('.need').filter({ hasText: 'Seed catalog' });
  await step('missing status leaves the quiet fleet on the list', () => hasText(entry, 'Nothing running'));
  await push([alpha({ standing: status('waiting', 'catalog-watcher'), worker_rows: [lead('catalog-watcher', { state: 'live', app: 'node' })] }), beta({ ...unread, ...urgent })]);
  await step('known own work removes the quiet entry', () => entry.waitFor({ state: 'hidden' }));
}]);

listJourneys.push(['Needs you counts entries and keeps genuine news from a scheduled chat', async (ctx, step) => {
  const twoAnswers = alpha({
    agents: [
      lead('catalog-lead', { unseen: true }),
      lead('second-lead', { unseen: true, text: 'The suppliers approved the dates.' }),
    ],
  });
  const scheduled = {
    ...beta({ ...unread, agent: { unseen: true, text: 'I found a discrepancy on the map.' } }),
    id: 'brief', name: 'Garden brief',
    agents: [lead('brief-lead', { unseen: true, text: 'I found a discrepancy on the map.' })],
  };
  const { page } = await scenario(ctx, [twoAnswers, scheduled, gamma()], { route: '#/', data: { jobs } });
  await step('two entries on one fleet both count and the scheduled chat’s news stays present', async () => {
    await hasText(page.locator('.needs-count'), /\b4\b/);
    await page.locator('.needs-count').click();
    assert.deepEqual(await readNames(page), ['Seed catalog', 'Seed catalog', 'Garden brief', 'Compost notes']);
    await hasText(list(page).locator('.need').filter({ hasText: 'Garden brief' }), 'New answer');
  });
}]);

listJourneys.push(['A working fleet with a blocked worker lists the actionable prompt', async (ctx, step) => {
  const worked = alpha({
    agent: { state: 'working' }, standing: status('working'),
    workers: 1,
    worker_rows: [lead('catalog-worker', { name: 'seed-labels', state: 'blocked', parent: 'catalog-lead',
      text: 'Approve the label format?', prompt: { question: 'Approve the label format?', signature: 'a', options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] },
    })],
  });
  const { page } = await scenario(ctx, [worked, beta()], { route: '#/' });
  await page.locator('.needs-count').click();
  await step('the blocked worker is listed and the working lead does not become Nothing running', async () => {
    const entry = list(page).locator('.need').filter({ hasText: 'Seed catalog' });
    assert.equal(await entry.count(), 1);
    await hasText(entry, 'Blocked');
    await hasText(entry, 'catalog-worker');
  });
}]);
