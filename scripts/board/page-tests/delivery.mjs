import assert from 'node:assert/strict';
import { absent, button, focus, focusButton, hasText, link, onCard, replyBox, scenario, see } from './browser.mjs';
import { alpha, beta, epoch, lead, status } from './fixtures.mjs';

const catalogMessages = ['Include French beans.', 'Mark the seed packet dates.', 'Add the summer squash.'];
const managerMessages = ['Check the map first.', 'Read the watering notes.', 'Keep the greenhouse logs.'];
const data = { messages: [
  ...catalogMessages.map((text, i) => ({ to: 'catalog-lead', text, at: epoch - (i + 1) * 600000 })),
  ...managerMessages.map((text, i) => ({ to: 'overlord-lead', text, at: epoch - (i + 4) * 600000 })),
] };
const list = (page) => page.getByRole('dialog', { name: 'Needs you' });

export const deliveryJourneys = [
  ['Sent lines disappear below fleet replies but remain in the list, table and Overlord box', async (ctx, step) => {
    const { page } = await scenario(ctx, [alpha(), beta()], { data });
    await step('Focus does not repeat the user’s sent lines', async () => {
      await onCard(page, 'Seed catalog');
      await see(replyBox(page));
      for (const text of catalogMessages) await absent(focus(page).getByText(text, { exact: false }));
    });
    for (const [id, messages] of [['catalog', catalogMessages], ['overlord', managerMessages]]) {
      await page.goto('#/fleet/' + id);
      await step(id + ' fleet Conversation has a reply box without duplicate sent lines', async () => {
        await see(page.getByRole('textbox', { name: /Message|Reply/ }));
        for (const text of messages) await absent(page.getByRole('main').getByText(text, { exact: false }));
      });
      await step(id + ' fleet Screen also omits duplicate sent lines', async () => {
        await page.getByRole('radio', { name: 'Screen', exact: true }).click();
        await see(page.getByText('Synthetic terminal output'));
        for (const text of messages) await absent(page.getByRole('main').getByText(text, { exact: false }));
        await page.getByRole('radio', { name: 'Conversation', exact: true }).click();
      });
    }
    await page.goto('#/');
    await step('Needs you still shows sent lines after unfolding Reply', async () => {
      await page.locator('.needs-count').click();
      const entry = list(page).locator('.need').filter({ hasText: 'Seed catalog' });
      await button(entry, 'Reply').click();
      for (const text of catalogMessages) await hasText(entry, text);
      await page.locator('.needs-count').click();
    });
    await step('the table keeps sent lines in the fleet reply', async () => {
      const row = page.locator('tbody[data-fleet="catalog"]');
      await button(row, 'Expand Seed catalog').click();
      await button(row, 'Message catalog-lead').click();
      for (const text of catalogMessages) await hasText(row, text);
    });
    await step('the top-bar box keeps the Robot Overlord’s sent lines', async () => {
      await button(page, 'Ask the Robot Overlord').click();
      const panel = page.getByRole('dialog', { name: 'Ask the Robot Overlord' });
      for (const text of managerMessages) await hasText(panel, text);
    });
  }],
  ['Focus shows the reply controls and lead address at narrow width', async (ctx, step) => {
    const answer = 'The rows were laid out in three sections. '.repeat(70);
    const first = alpha({ agents: [
      lead('catalog-lead', { text: answer }),
      lead('second-catalog-lead'),
    ] });
    const { page } = await scenario(ctx, [first, beta()], { viewport: { width: 390, height: 800 } });
    await onCard(page, 'Seed catalog');
    await step('narrow window fits the board and identifies the active lead', async () => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page scrolls sideways');
      await hasText(page.locator('.focus-head'), 'catalog-lead');
      assert.match((await replyBox(page).getAttribute('placeholder')) ?? '', /What.s next\?/);
      await see(focusButton(page, /Close/));
      await see(focusButton(page, 'Snooze'));
    });
    await page.setViewportSize({ width: 1050, height: 800 });
    await step('Send, Stay and Snooze sit below the reply while message tools stay alongside', async () => {
      const box = await replyBox(page).boundingBox();
      const centers = async (selector) => {
        const item = await focusButton(page, selector).boundingBox();
        assert(item, 'missing visible control ' + selector);
        return { y: item.y + item.height / 2, x: item.x + item.width / 2 };
      };
      for (const label of ['Send', 'Stay here', 'Snooze']) {
        assert((await centers(label)).y >= box.y + box.height, label + ' should sit below the reply');
      }
      for (const label of ['Upload files', 'Add secure text', /Effort:/]) {
        const control = await centers(label);
        assert(control.y >= box.y && control.y <= box.y + box.height, label + ' should sit alongside the reply');
      }
      await absent(focus(page).getByText(/dealt with/i));
    });
  }],
  ['Quiet Needs you card offers the four actions for its fleet', async (ctx, step) => {
    const closed = { 'POST /api/close': {} };
    const { page, post, push } = await scenario(ctx, [alpha(), beta()], { route: '#/', responses: closed });
    await page.locator('.needs-count').click();
    const entry = list(page).locator('.need').filter({ hasText: 'Seed catalog' });
    await step('Reply expands the right composer and opens its fleet from Open', async () => {
      await button(entry, 'Reply').click();
      await see(entry.getByRole('textbox', { name: /catalog-lead/ }));
      await absent(button(entry, /Got it/));
      await link(entry, 'Open').click();
      await page.waitForURL(/#\/fleet\/catalog$/);
    });
    await page.goto('#/');
    await page.locator('.needs-count').click();
    await step('Snooze opens the duration dialog for the right fleet', async () => {
      await button(entry, 'Snooze').click();
      const dialog = page.locator('dialog[open]');
      await hasText(dialog, 'Seed catalog');
      await button(dialog, 'Cancel').click();
      await absent(dialog);
    });
    await step('Close confirms the fleet and uses the retire plan for its lead', async () => {
      if (!await list(page).isVisible()) await page.locator('.needs-count').click();
      await button(entry, /^Close/).click();
      const dialog = page.locator('dialog[open]');
      await hasText(dialog, 'Seed catalog');
      await button(dialog, 'Close it').click();
      const request = (await post('/api/close'))[0];
      assert.equal(request.body.address, 'catalog-lead');
      await push([beta()]);
    });
  }],
  ['About this page says Snooze keeps the fleet open', async (ctx, step) => {
    const { page } = await scenario(ctx, [alpha({ standing: status('finished') })], { route: '#/' });
    await step('the expanded help explains what Snooze does', async () => {
      await page.getByText('About this page', { exact: true }).click();
      await see(page.getByText(/Snooze keeps the fleet open\./));
    });
  }],
];

for (const source of ['fleet page', 'table']) {
  deliveryJourneys.push(['An unstarted message from the ' + source + ' returns the quiet fleet to Needs you', async (ctx, step) => {
    const { page, post } = await scenario(ctx, [alpha(), beta()], {
      route: source === 'table' ? '#/' : '#/fleet/catalog',
      responses: { 'POST /api/message': {} },
    });
    const target = source === 'table' ? page.locator('tbody[data-fleet="catalog"]') : page.getByRole('main');
    if (source === 'table') {
      await button(target, 'Expand Seed catalog').click();
      await button(target, 'Message catalog-lead').click();
    }
    await target.getByRole('textbox', { name: /catalog-lead/ }).fill('Please verify the supplier list.');
    const response = page.waitForResponse((got) => got.url().endsWith('/api/message'));
    await button(target, 'Send').click();
    await (await response).finished();
    assert.equal((await post('/api/message'))[0].body.address, 'catalog-lead');
    await absent(page.getByText(/^Sending…?$/));
    await step('sending removes the fleet from Needs you while waiting for its agent', async () => {
      await hasText(page.locator('.needs-count'), /\b1\b/);
      await page.locator('.needs-count').click();
      await absent(list(page).locator('.need').filter({ hasText: 'Seed catalog' }));
    });
    await page.clock.fastForward(32000);
    await step('after 30 seconds the fleet is listed with the warning', async () => {
      const entry = list(page).locator('.need').filter({ hasText: 'Seed catalog' });
      await hasText(entry, 'Nothing running');
      await hasText(entry, /message hasn.t started the agent/i);
    });
  }]);
}

deliveryJourneys.push(['With no fleets listed, Send submits the Robot Overlord message without an address and restores the draft on error', async (ctx, step) => {
  const { page, post } = await scenario(ctx, [], {
    route: '#/', data: { fleets: [] },
    responses: { 'POST /api/message': { status: 400, json: { error: 'The Robot Overlord is unavailable.' } } },
  });
  await button(page, 'Ask the Robot Overlord').click();
  const panel = page.getByRole('dialog', { name: 'Ask the Robot Overlord' });
  const editor = panel.getByRole('textbox');
  await editor.fill('Please open the seed catalog.');
  await button(panel, 'Send').click();
  await step('the board gets the request and the reported failure restores the text', async () => {
    assert.deepEqual((await post('/api/message'))[0].body, { text: 'Please open the seed catalog.' });
    await hasText(page.getByRole('alert'), 'The Robot Overlord is unavailable.');
    assert.equal(await editor.inputValue(), 'Please open the seed catalog.');
  });
}]);
