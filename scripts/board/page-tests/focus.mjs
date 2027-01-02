import assert from 'node:assert/strict';
import { absent, button, focus, focusButton, hasText, link, onCard, replyBox, scenario, see, waitFor } from './browser.mjs';
import { alpha, beta, gamma, epoch, laterReply, room, status, unread, urgent } from './fixtures.mjs';

const gotIt = (page) => focusButton(page, /Got it/);
const snooze = (page) => focusButton(page, 'Snooze');
const skip = (page) => focusButton(page, 'Skip for now');
const stay = (page) => focusButton(page, 'Stay here');
const end = (page) => focus(page).getByText(/That.s all of them/);
const seen = { 'POST /api/seen': {} };
const send = { 'POST /api/message': {} };
async function deliver(page) {
  const response = page.waitForResponse((received) => received.url().endsWith('/api/message'));
  await focusButton(page, 'Send').click();
  const result = await response;
  await result.finished();
  await absent(page.getByText(/^Sending…?$/));
}

export const focusJourneys = [
  ['An urgent quiet fleet comes first in the user order', async (ctx, step) => {
    const { page } = await scenario(ctx, [alpha(urgent), beta({ ...unread, ...urgent })]);
    await step('first urgent fleet is the seed catalog', () => onCard(page, 'Seed catalog'));
  }],
  ['Got it stays on the first urgent fleet until the user decides what comes next', async (ctx, step) => {
    const { page, post } = await scenario(ctx, [alpha({ ...unread, ...urgent }), beta({ ...unread, ...urgent })], { responses: seen });
    await step('Got it goes to the first fleet', async () => {
      await onCard(page, 'Seed catalog');
      await gotIt(page).click();
      assert.equal((await post('/api/seen'))[0].body.address, 'catalog-lead');
    });
    await step('same fleet is still shown as Nothing running with a reply prompt', async () => {
      await onCard(page, 'Seed catalog');
      await absent(gotIt(page));
      const box = replyBox(page);
      assert.match((await box.getAttribute('placeholder')) ?? '', /What.s next\?/);
      await box.fill('There is one more thing.');
      assert.equal(await box.inputValue(), 'There is one more thing.');
      await see(snooze(page));
      await see(focusButton(page, /Close/));
    });
  }],
  ['A failed Got it leaves the first fleet and draft available', async (ctx, step) => {
    const { page, post } = await scenario(ctx, [alpha(unread), beta()], {
      responses: { 'POST /api/seen': { status: 500, json: { error: 'Could not mark this reply read.' } } },
    });
    await onCard(page, 'Seed catalog');
    await replyBox(page).fill('Draft for this fleet');
    await gotIt(page).click();
    await post('/api/seen');
    await step('the board reports failure and restores the actionable entry', async () => {
      await see(page.getByText(/Could not mark this reply read/));
      await onCard(page, 'Seed catalog');
      assert.equal(await replyBox(page).inputValue(), 'Draft for this fleet');
      await see(gotIt(page));
    });
  }],
  ['A hidden progress reply advances once the 30-second hold finishes', async (ctx, step) => {
    const { page, push, post } = await scenario(ctx, room, { responses: send });
    await onCard(page, 'Seed catalog');
    await replyBox(page).fill('Thanks, the catalog is ready.');
    await deliver(page);
    assert.equal((await post('/api/message'))[0].body.address, 'catalog-lead');
    await page.clock.fastForward(5000);
    await push([alpha({ agent: laterReply() }), beta(), gamma()]);
    await page.clock.fastForward(23000);
    await step('the first fleet remains the card before 30 seconds', () => onCard(page, 'Seed catalog'));
    await page.clock.fastForward(3000);
    await step('the orchard comes up after the wait', () => onCard(page, 'Orchard map'));
    await push([alpha({ agent: laterReply() }), beta({ agent: { state: 'working' }, standing: status('working') }), gamma()]);
    await step('the catalog keeps its priority ahead of the compost fleet', () => onCard(page, 'Seed catalog'));
  }],
  ['A progress reply stays as New answer with Hide progress updates disabled', async (ctx, step) => {
    const { page, push, post } = await scenario(ctx, room, {
      preferences: { 'overlord-board.hide-needless': 'off' }, responses: send,
    });
    await onCard(page, 'Seed catalog');
    await replyBox(page).fill('Thanks, the catalog is ready.');
    await deliver(page);
    await post('/api/message');
    await page.clock.fastForward(5000);
    await push([alpha({ agent: laterReply() }), beta(), gamma()]);
    await page.clock.fastForward(31000);
    await step('the first fleet retains its New answer and Got it', async () => {
      await onCard(page, 'Seed catalog');
      await hasText(page.locator('.focus-head'), 'New answer');
      await see(gotIt(page));
    });
  }],
  ['A delivered message that never starts the agent returns the fleet with a warning', async (ctx, step) => {
    const { page, post } = await scenario(ctx, [alpha()], { responses: send });
    await onCard(page, 'Seed catalog');
    await replyBox(page).fill('Please check the supplier list.');
    await deliver(page);
    await post('/api/message');
    await page.clock.fastForward(32000);
    await step('the fleet comes back with Nothing running and a message warning', async () => {
      await onCard(page, 'Seed catalog');
      await hasText(page.locator('.focus-head'), 'Nothing running');
      await hasText(focus(page), /message.{0,55}(?:hasn.t|didn.t|not).{0,30}start/i);
    });
  }],
  ['When Send fails after Got it, Focus restores the draft and keeps the answer acknowledged', async (ctx, step) => {
    const { page, post } = await scenario(ctx, [alpha(unread), beta(), gamma()], {
      responses: { ...seen, 'POST /api/message': { status: 500, json: { error: 'Could not deliver this message.' } } },
    });
    await onCard(page, 'Seed catalog');
    await gotIt(page).click();
    assert.equal((await post('/api/seen'))[0].body.address, 'catalog-lead');
    await waitFor(() => page.evaluate(() => JSON.parse(localStorage.getItem('overlord-board.answered') ?? '[]')),
      (marks) => marks.includes('catalog-lead@' + (epoch - 180000)), 'the saved Got it mark');
    await onCard(page, 'Seed catalog');
    await hasText(page.locator('.focus-head'), 'Nothing running');
    const draft = 'Please check the supplier list.';
    await replyBox(page).fill(draft);
    await deliver(page);
    assert.deepEqual((await post('/api/message'))[0].body, { address: 'catalog-lead', text: draft });
    await step('the draft returns and the answer stays acknowledged after reload', async () => {
      await onCard(page, 'Seed catalog');
      await hasText(page.locator('body'), /Could not deliver this message/);
      await waitFor(() => replyBox(page).inputValue(), (value) => value === draft, draft);
      await hasText(page.locator('.focus-head'), 'Nothing running');
      await absent(gotIt(page));
      await page.reload();
      await onCard(page, 'Seed catalog');
      await hasText(page.locator('.focus-head'), 'Nothing running');
      await absent(gotIt(page));
      assert.equal(await replyBox(page).inputValue(), draft);
    });
  }],
  ['Skipping the only card ends the round, which survives reload', async (ctx, step) => {
    const { page } = await scenario(ctx, [alpha()]);
    await onCard(page, 'Seed catalog');
    await step('Skip for now leads to the end screen and count', async () => {
      await skip(page).click();
      await see(end(page));
      await see(focus(page).getByText('1 card left', { exact: true }));
    });
    await step('reload keeps the end screen', async () => {
      await page.reload();
      await see(end(page));
    });
    await step('Go round again reopens the seed catalog', async () => {
      await focusButton(page, 'Go round again').click();
      await onCard(page, 'Seed catalog');
    });
    await step('Back to fleets leaves the round', async () => {
      await skip(page).click();
      await focusButton(page, 'Back to fleets').click();
      await page.waitForURL(/#\/$/);
    });
  }],
  ['A skipped fleet stays skipped when its dependency finishes', async (ctx, step) => {
    const waiting = gamma({ standing: status('waiting', 'orchard') });
    const { page, push } = await scenario(ctx, [waiting, beta({ agent: { state: 'working' }, standing: status('working') })]);
    await onCard(page, 'Compost notes');
    await step('the waiting fleet names the dependency while it works', () => waitFor(
      () => replyBox(page).getAttribute('placeholder'), (text) => /Orchard map/.test(text ?? ''), 'placeholder to name Orchard map',
    ));
    await skip(page).click();
    await see(end(page));
    await push([waiting, beta(unread)]);
    await step('the dependency can appear as news and the skipped fleet stays behind it', () => onCard(page, 'Orchard map'));
    await skip(page).click();
    await step('after skipping the new answer the round ends', () => see(end(page)));
  }],
];

for (const way of ['Exit focus', 'fleet page', 'browser Back', 'top-bar link']) {
  focusJourneys.push(['Leaving through ' + way + ' clears skips and Stay', async (ctx, step) => {
    const { page } = await scenario(ctx, room, { route: '#/' });
    await page.goto('#/focus');
    await onCard(page, 'Seed catalog');
    await skip(page).click();
    await onCard(page, 'Orchard map');
    await stay(page).click();
    await replyBox(page).fill('Keep my orchard draft.');
    await step('a reload keeps the skip, Stay and draft', async () => {
      await page.reload();
      await onCard(page, 'Orchard map');
      await see(focusButton(page, 'Unpin'));
      assert.equal(await replyBox(page).inputValue(), 'Keep my orchard draft.');
    });
    await step('leaving and re-entering starts from the first fleet without Stay', async () => {
      if (way === 'Exit focus') await focusButton(page, way).click();
      if (way === 'fleet page') await link(page.locator('.focus-head'), /Orchard map/).click();
      if (way === 'browser Back') await page.goBack();
      if (way === 'top-bar link') await link(page.getByRole('navigation', { name: 'Pages' }), 'Triggers').click();
      await absent(focus(page));
      if (way === 'browser Back') await page.goForward();
      else await page.goto('#/focus');
      await onCard(page, 'Seed catalog');
      await see(stay(page));
      await skip(page).click();
      assert.equal(await replyBox(page).inputValue(), 'Keep my orchard draft.');
    });
  }]);
}

focusJourneys.push(['Send failure after the wait restores the original card and draft', async (ctx, step) => {
  let fail;
  const failed = new Promise((resolve) => { fail = resolve; });
  const { page, post } = await scenario(ctx, room, {
    responses: { 'POST /api/message': () => failed },
  });
  await onCard(page, 'Seed catalog');
  const draft = 'Check the supplier list when you can.';
  await replyBox(page).fill(draft);
  await focusButton(page, 'Send').click();
  await post('/api/message');
  await focusButton(page, 'Move on now').click();
  await onCard(page, 'Orchard map');
  await page.clock.fastForward(32000);
  fail({ status: 500, json: { error: 'The delayed send did not make it.' } });
  await step('the rejected send returns the user to their exact original draft', async () => {
    await hasText(page.locator('body'), 'The delayed send did not make it.');
    await onCard(page, 'Seed catalog');
    await waitFor(() => replyBox(page).inputValue(), (value) => value === draft, draft);
  });
}]);

for (const delivered of [false, true]) {
  focusJourneys.push([`A ${delivered ? 'successful' : 'failed'} Send keeps the next draft when the editor changes views`, async (ctx, step) => {
    let release;
    const response = new Promise((resolve) => { release = resolve; });
    const { page, post } = await scenario(ctx, [alpha(unread), beta()], {
      responses: { 'POST /api/message': () => response },
    });
    const first = 'Please check the seed packets.';
    const second = delivered ? first : 'Keep the spring order too.';
    await onCard(page, 'Seed catalog');
    await replyBox(page).fill(first);
    await focusButton(page, 'Send').click();
    await post('/api/message');
    await page.goto('#/fleet/catalog');
    const editor = page.getByRole('main').getByRole('textbox', { name: /message catalog-lead/i });
    await see(editor);
    await step('the reopened editor starts empty and keeps the next draft after delivery settles', async () => {
      assert.equal(await editor.inputValue(), '');
      await editor.fill(second);
      const settled = page.waitForResponse((result) => result.url().endsWith('/api/message'));
      release(delivered ? {} : { status: 500, json: { error: 'Message failed.' } });
      await (await settled).finished();
      await page.waitForFunction(() => Boolean(document.querySelector('main button[aria-label=Send]:enabled')));
      const expected = delivered ? second : `${first}\n${second}`;
      await waitFor(() => editor.inputValue(), (value) => value === expected, expected);
      await page.reload();
      await see(editor);
      assert.equal(await editor.inputValue(), expected);
    });
  }]);
}

focusJourneys.push(['Reload recovers an unconfirmed send separately from the new draft', async (ctx, step) => {
  let release;
  const response = new Promise((resolve) => { release = resolve; });
  const { page, post } = await scenario(ctx, [alpha()], { responses: { 'POST /api/message': () => response } });
  await replyBox(page).fill('Confirm the seed order.');
  await focusButton(page, 'Send').click();
  await post('/api/message');
  await replyBox(page).fill('Check the supplier too.');
  await step('both texts are recoverable in the composer after reload', async () => {
    await page.reload();
    await see(replyBox(page));
    assert.equal(await replyBox(page).inputValue(), 'Confirm the seed order.\nCheck the supplier too.');
  });
  release({ status: 500, json: { error: 'Message failed.' } });
}]);

focusJourneys.push(['A late failure keeps the composer on the fleet the user is writing to', async (ctx, step) => {
  let release;
  const response = new Promise((resolve) => { release = resolve; });
  const { page, post } = await scenario(ctx, room, {
    responses: { 'POST /api/message': (body) => body.address === 'catalog-lead' ? response : {} },
  });
  await replyBox(page).fill('Count the seed packets.');
  await focusButton(page, 'Send').click();
  await post('/api/message');
  await focusButton(page, 'Move on now').click();
  await onCard(page, 'Orchard map');
  await replyBox(page).fill('Start with the north rows.');
  await step('continued typing and Send still go to Orchard map', async () => {
    release({ status: 500, json: { error: 'Message failed.' } });
    await hasText(page.getByRole('alert'), 'Message failed.');
    await onCard(page, 'Orchard map');
    await replyBox(page).press('End');
    await replyBox(page).pressSequentially(' Thanks.');
    await focusButton(page, 'Send').click();
    const requests = await waitFor(() => post('/api/message'), (items) => items.length === 2, 'two messages');
    assert.deepEqual(requests[1].body, { address: 'orchard-lead', text: 'Start with the north rows. Thanks.' });
  });
}]);

focusJourneys.push(['An agent starting before the Send response still gets the full Focus wait', async (ctx, step) => {
  let release;
  const response = new Promise((resolve) => { release = resolve; });
  const { page, post, push } = await scenario(ctx, [alpha(unread), beta()], {
    responses: { 'POST /api/message': () => response },
  });
  await replyBox(page).fill('Count the seed packets.');
  await focusButton(page, 'Send').click();
  await post('/api/message');
  await push([alpha({ agent: { ...unread.agent, state: 'working' } }), beta()]);
  const delivered = page.waitForResponse((result) => result.url().endsWith('/api/message'));
  release({});
  await (await delivered).finished();
  await step('an early working event does not advance to Orchard before the wait expires', async () => {
    await page.clock.fastForward(28000);
    await onCard(page, 'Seed catalog');
    await see(focusButton(page, 'Move on now'));
    await page.clock.fastForward(3000);
    await onCard(page, 'Orchard map');
  });
}]);

focusJourneys.push(['Closing a sending tab preserves both drafts and delivery uncertainty survives a failed retry', async (ctx, step) => {
  let release;
  const response = new Promise((resolve) => { release = resolve; });
  const first = await scenario(ctx, [alpha()], { responses: { 'POST /api/message': () => response } });
  const before = 'Confirm the seed order.  \n';
  const after = 'Check the supplier too.  ';
  const recovered = `${before}\n${after}`;
  await replyBox(first.page).fill(before);
  await focusButton(first.page, 'Send').click();
  await first.post('/api/message');
  await replyBox(first.page).fill(after);
  const second = await scenario(ctx, [alpha()]);
  await see(replyBox(second.page));
  await step('a different tab sees the new draft while the request is live', async () => {
    assert.equal(await replyBox(second.page).inputValue(), after);
  });
  await first.page.close();
  const fresh = await scenario(ctx, [alpha()], {
    responses: { 'POST /api/message': { status: 500, json: { error: 'Retry failed.' } } },
  });
  await step('the open tab and a fresh tab both see the recovered texts and the warning', async () => {
    await waitFor(() => replyBox(second.page).inputValue(),
      (text) => text === recovered, 'both drafts');
    await see(focus(second.page).getByText(/delivery could not be confirmed/));
    await see(replyBox(fresh.page));
    assert.equal(await replyBox(fresh.page).inputValue(), recovered);
    await see(focus(fresh.page).getByText(/delivery could not be confirmed/));
  });
  release({ status: 500, json: { error: 'Message failed.' } });
  await step('a failed retry restores both drafts and the notice, including after reload', async () => {
    const { page, post } = fresh;
    await focusButton(page, 'Stay here').click();
    await focusButton(page, 'Send').click();
    assert.equal((await post('/api/message'))[0].body.text, recovered.trim());
    await hasText(page.getByRole('alert'), 'Retry failed.');
    await waitFor(() => replyBox(page).inputValue(), (text) => text === recovered, 'the exact recovered text');
    await see(focus(page).getByText(/delivery could not be confirmed/));
    await page.reload();
    await see(replyBox(page));
    assert.equal(await replyBox(page).inputValue(), recovered);
    await see(focus(page).getByText(/delivery could not be confirmed/));
  });
}]);

focusJourneys.push(['Drafts for different recipients survive two tabs editing together', async (ctx, step) => {
  const first = await scenario(ctx, [alpha()]);
  const second = await scenario(ctx, [beta()]);
  await Promise.all([replyBox(first.page).fill('Draft for seeds'), replyBox(second.page).fill('Draft for orchard')]);
  await step('each reloaded editor keeps its own text', async () => {
    await Promise.all([first.page.reload(), second.page.reload()]);
    await see(replyBox(first.page));
    await see(replyBox(second.page));
    assert.equal(await replyBox(first.page).inputValue(), 'Draft for seeds');
    assert.equal(await replyBox(second.page).inputValue(), 'Draft for orchard');
  });
}]);

focusJourneys.push(['An open composer keeps its text when an abandoned draft would expire', async (ctx, step) => {
  const { page, push } = await scenario(ctx, [alpha()]);
  await replyBox(page).fill('Keep my unfinished seed order.');
  await page.clock.fastForward(25 * 3600_000);
  await push([alpha({ standing: { state: 'person', line: 'Waiting for a reply' } })]);
  await step('the still-open editor keeps its text on the next render', async () => {
    await onCard(page, 'Seed catalog');
    assert.equal(await replyBox(page).inputValue(), 'Keep my unfinished seed order.');
  });
}]);

focusJourneys.push(['A confirmed send still warns after reload when the agent does not start', async (ctx, step) => {
  const { page, post } = await scenario(ctx, [alpha()], { responses: { 'POST /api/message': {} } });
  await replyBox(page).fill('Count the seed packets.');
  await focusButton(page, 'Send').click();
  await post('/api/message');
  await page.waitForFunction(() => Boolean(sessionStorage.getItem('overlord-board.deliveries')?.includes('catalog-lead')));
  await page.reload();
  await step('the warning appears when the saved delivery reaches its deadline', async () => {
    await absent(page.locator('.focus-head').filter({ hasText: 'Seed catalog' }));
    await page.clock.fastForward(32000);
    await onCard(page, 'Seed catalog');
    await hasText(focus(page), /message hasn.t started/);
  });
}]);

focusJourneys.push(['The first pinned reply warns while a second Send is pending and stays in the conversation after failure', async (ctx, step) => {
  const first = 'Count the seed packets.';
  const second = 'Confirm the number of trays.';
  let release;
  const response = new Promise((resolve) => { release = resolve; });
  const { page, post, state } = await scenario(ctx, [alpha()], {
    responses: { 'POST /api/message': (request) => request.text === first ? {} : response },
  });
  await onCard(page, 'Seed catalog');
  await focusButton(page, 'Stay here').click();
  await replyBox(page).fill(first);
  await focusButton(page, 'Send').click();
  await post('/api/message');
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('overlord-board.deliveries'))?.some(([address]) => address === 'catalog-lead'));
  await replyBox(page).fill(second);
  await focusButton(page, 'Send').click();
  await step('the first message warns at its deadline before the second request finishes', async () => {
    await waitFor(() => state.posts, (requests) => requests.some(({ path, body }) => path === '/api/message' && body.text === second), 'the pending second Send');
    await absent(focus(page).getByText(/message hasn.t started/));
    await page.clock.fastForward(30000);
    await hasText(page.locator('.focus-head'), 'Nothing running');
    await hasText(focus(page), /message hasn.t started/);
  });
  release({ status: 500, json: { error: 'Message failed.' } });
  await step('the first line stays and the second returns to the draft', async () => {
    await hasText(page.getByRole('alert'), 'Message failed.');
    const conversation = focus(page).locator('.conversation');
    await hasText(conversation, first);
    assert.equal(await replyBox(page).inputValue(), second);
    await absent(focus(page).getByText(/delivery could not be confirmed/));
    await absent(conversation.getByText(second, { exact: true }));
  });
  await step('the original start warning still appears after reload', async () => {
    await page.reload();
    await page.clock.fastForward(32000);
    await onCard(page, 'Seed catalog');
    await hasText(focus(page), /message hasn.t started/);
  });
}]);

for (const delivered of [true, false]) {
  focusJourneys.push([`A stale Send preserves a newer draft when delivery ${delivered ? 'succeeds' : 'fails'}`, async (ctx, step) => {
    let release;
    const response = new Promise((resolve) => { release = resolve; });
    const original = 'Count the seed packets.  \n\n';
    const newer = delivered ? 'Check the number of trays.' : original;
    const first = await scenario(ctx, [alpha()], { responses: { 'POST /api/message': () => response } });
    const second = await scenario(ctx, [alpha()]);
    await focusButton(first.page, 'Stay here').click();
    await replyBox(first.page).fill(original);
    await first.page.evaluate((text) => {
      const key = 'overlord-board.draft.catalog-lead';
      const current = JSON.parse(localStorage.getItem(key));
      // The newer write is visible to storage before the stale editor has
      // rendered it. Press Send in that same task.
      localStorage.setItem(key, JSON.stringify({ ...current, text, revision: crypto.randomUUID() }));
      document.querySelector('main.focus button.send').click();
    }, newer);
    const sent = await first.post('/api/message');
    assert.equal(sent[0].body.text, original.trim());
    release(delivered ? {} : { status: 500, json: { error: 'Message failed.' } });
    await step('the other editor preserves the exact new revision', async () => {
      if (!delivered) await hasText(first.page.getByRole('alert'), 'Message failed.');
      const expected = delivered ? newer : `${original}\n${newer}`;
      await waitFor(() => replyBox(second.page).inputValue(), (value) => value === expected, expected);
    });
  }]);
}

focusJourneys.push(['Two failed requests to one recipient both return to the draft', async (ctx, step) => {
  let release;
  const response = new Promise((resolve) => { release = resolve; });
  const responses = { 'POST /api/message': () => response };
  const first = await scenario(ctx, [alpha()], { responses });
  const second = await scenario(ctx, [alpha()], { responses });
  for (const { page } of [first, second]) await focusButton(page, 'Stay here').click();
  await replyBox(first.page).fill('Count the trays.\n\n');
  await focusButton(first.page, 'Send').click();
  await first.post('/api/message');
  await replyBox(second.page).fill('Check the labels.  ');
  await focusButton(second.page, 'Send').click();
  await second.post('/api/message');
  release({ status: 500, json: { error: 'Message failed.' } });
  await step('both tabs retain both texts verbatim', async () => {
    const originals = ['Count the trays.\n\n', 'Check the labels.  '];
    const possible = [originals.join('\n'), [...originals].reverse().join('\n')];
    for (const { page } of [first, second]) {
      await hasText(page.getByRole('alert'), 'Message failed.');
      await waitFor(() => replyBox(page).inputValue(), (text) => possible.includes(text), 'both failed drafts');
    }
  });
}]);

focusJourneys.push(['A secure-text attachment does not revive an expired draft', async (ctx, step) => {
  const expired = JSON.stringify({ text: 'This abandoned draft should stay out.', at: 1, unconfirmed: true });
  const { page, post } = await scenario(ctx, [alpha()], {
    preferences: { 'overlord-board.draft.catalog-lead': expired },
    responses: { 'POST /api/secure-text': { json: { path: '/garden/seed-notes.txt' } } },
  });
  await onCard(page, 'Seed catalog');
  assert.equal(await replyBox(page).inputValue(), '');
  await absent(focus(page).getByText(/delivery could not be confirmed/));
  await focusButton(page, 'Add secure text').click();
  const dialog = page.getByRole('dialog', { name: 'Add secure text' });
  await dialog.getByRole('textbox', { name: 'Secure text' }).fill('Sample garden notes');
  await button(dialog, 'Add to message').click();
  await step('the composer contains only the new attachment reference', async () => {
    await post('/api/secure-text');
    await absent(dialog);
    assert.match(await replyBox(page).inputValue(), /^Secure text is in \/garden\/seed-notes\.txt\./);
    await absent(focus(page).getByText(/delivery could not be confirmed/));
  });
}]);
