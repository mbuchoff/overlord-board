import assert from 'node:assert/strict';
import { absent, button, focus, focusButton, hasText, onCard, replyBox, scenario, see } from './browser.mjs';
import { alpha, beta, gamma, laterReply, room, status, unread, urgent } from './fixtures.mjs';

const skip = (page) => focusButton(page, 'Skip for now');
const gotIt = (page) => focusButton(page, /Got it/);
const banner = (page) => focus(page).locator('.took-over');
const end = (page) => focus(page).getByText(/That.s all of them/);
const seen = { 'POST /api/seen': {} };

export const roundJourneys = [
  ['The urgent takeover banner names the card that actually comes next', async (ctx, step) => {
    const original = gamma(unread);
    const first = alpha({ ...urgent, ...unread });
    const second = beta({ ...urgent, ...unread });
    const { page, push, post } = await scenario(ctx, [original], { responses: seen });
    await onCard(page, 'Compost notes');
    await push([first, original]);
    await onCard(page, 'Seed catalog');
    await step('the first interruption names the fleet the user was on', () => hasText(banner(page), /Next.*Compost notes/));
    await push([first, second, original]);
    await gotIt(page).click();
    await post('/api/seen');
    await page.clock.fastForward(700);
    await step('Got it leaves the first urgent fleet’s decision on screen', async () => {
      await onCard(page, 'Seed catalog');
      assert.match((await replyBox(page).getAttribute('placeholder')) ?? '', /What.s next\?/);
    });
    await step('the banner reflects the second urgent fleet before it takes over', async () => {
      await hasText(banner(page), /Next.*Orchard map/);
      await skip(page).click();
      await onCard(page, 'Orchard map');
    });
  }],
  ['Skipping an urgent card allows it back after another card is dealt with', async (ctx, step) => {
    const { page, post } = await scenario(ctx, [alpha({ ...urgent, ...unread }), beta(unread)], { responses: seen });
    await onCard(page, 'Seed catalog');
    await skip(page).click();
    await onCard(page, 'Orchard map');
    await gotIt(page).click();
    await post('/api/seen');
    await page.clock.fastForward(700);
    await step('after dealing with the orchard card the skipped urgent answer returns', async () => {
      // The Orchard fleet keeps its What's next? card until the user moves on.
      await onCard(page, 'Orchard map');
      await hasText(page.locator('.focus-head'), 'Nothing running');
      await skip(page).click();
      await onCard(page, 'Seed catalog');
      await absent(end(page));
    });
  }],
  ['An urgent Nothing running entry joins the round without interrupting the current card', async (ctx, step) => {
    const original = beta(unread);
    const { page, push } = await scenario(ctx, [original, gamma()]);
    await onCard(page, 'Orchard map');
    await push([alpha(urgent), original, gamma()]);
    await step('the open answer stays on screen and the normal skip reaches the urgent quiet fleet', async () => {
      await onCard(page, 'Orchard map');
      await absent(banner(page));
      await skip(page).click();
      await onCard(page, 'Seed catalog');
    });
  }],
  ['Moving a quiet fleet above the current card brings the promoted fleet into focus', async (ctx, step) => {
    const { page, push } = await scenario(ctx, room);
    await onCard(page, 'Seed catalog');
    await push([gamma({ priority: 1 }), alpha({ priority: 2 }), beta()]);
    await step('the newly first quiet fleet comes up immediately', () => onCard(page, 'Compost notes'));
  }],
  ['A new answer reopens the all-skipped screen at the same fleet address', async (ctx, step) => {
    const { page, push } = await scenario(ctx, [alpha()]);
    await onCard(page, 'Seed catalog');
    await skip(page).click();
    await see(end(page));
    await push([alpha({ agent: laterReply({ text: 'The supplier found new seed packets.', reply: { kind: 'news' } }) })]);
    await step('fresh news appears on its own', async () => {
      await onCard(page, 'Seed catalog');
      await hasText(page.locator('.focus-head'), 'New answer');
      await absent(end(page));
    });
  }],
  ['A skipped quiet card survives reload while its last reply is checking', async (ctx, step) => {
    const first = alpha();
    const { page, push, reloadWith } = await scenario(ctx, [first, beta()]);
    await onCard(page, 'Seed catalog');
    await skip(page).click();
    await onCard(page, 'Orchard map');
    await reloadWith([alpha({ agent: { reply: { kind: 'checking' } } }), beta()]);
    await onCard(page, 'Orchard map');
    await push([first, beta()]);
    await step('skipping the Orchard card ends the round without revisiting the skipped Seed card', async () => {
      await onCard(page, 'Orchard map');
      await skip(page).click();
      await see(end(page));
    });
  }],
  ['Move on now releases an active wait without losing the other fleet', async (ctx, step) => {
    const { page, push } = await scenario(ctx, room, { responses: { 'POST /api/message': {} } });
    await onCard(page, 'Seed catalog');
    await replyBox(page).fill('Would you verify the seed list?');
    await focusButton(page, 'Send').click();
    await push([alpha({ agent: { state: 'working' }, standing: status('working') }), beta(), gamma()]);
    await step('the quick advance during an answer wait goes to the next fleet', async () => {
      await focusButton(page, 'Move on now').click();
      await onCard(page, 'Orchard map');
    });
  }],
];

roundJourneys.push(['A quiet card that gains a background task pauses before the next composer takes typing', async (ctx, step) => {
  const { page, push } = await scenario(ctx, [alpha(urgent), beta(urgent), gamma({ ...urgent, ...unread })]);
  await onCard(page, 'Seed catalog');
  await replyBox(page).fill('Leave the last row open.');
  const busy = alpha({ ...urgent, agent: { background: 'packing-labels' } });
  await push([busy, beta(urgent), gamma({ ...urgent, ...unread })]);
  await onCard(page, 'Seed catalog');
  assert.equal(await replyBox(page).inputValue(), 'Leave the last row open.');
  await replyBox(page).fill('');
  const locked = focus(page).locator('.need[inert]');
  await step('the next fleet is the first quiet urgent fleet and waits through more typing', async () => {
    await onCard(page, 'Orchard map');
    await see(locked);
    await page.clock.fastForward(600);
    await page.keyboard.type('a');
    await page.clock.fastForward(300);
    await see(locked);
    await page.clock.fastForward(900);
    await absent(locked);
    assert.equal(await replyBox(page).inputValue(), '');
  });
}]);

roundJourneys.push(['An urgent card names the reply wait it interrupts', async (ctx, step) => {
  const { page, post, push } = await scenario(ctx, [alpha(), gamma()], { responses: { 'POST /api/message': {} } });
  await replyBox(page).fill('Count the seed packets.');
  await focusButton(page, 'Send').click();
  await post('/api/message');
  await see(focusButton(page, 'Move on now'));
  await push([alpha({ agent: { state: 'working' } }), beta({ ...urgent, ...unread }), gamma()]);
  await step('the banner names Seed catalog and Back to it now returns to its wait', async () => {
    await onCard(page, 'Orchard map');
    await hasText(banner(page), 'back to Seed catalog');
    await focusButton(page, 'Back to it now').click();
    await onCard(page, 'Seed catalog');
    await see(focusButton(page, 'Move on now'));
  });
}]);

roundJourneys.push(['A replacement blocked prompt reopens the round at the same turn and time', async (ctx, step) => {
  const prompt = (signature, question) => alpha({ agent: {
    state: 'blocked', text: question, prompt: { signature, question, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] },
  } });
  const first = prompt('approve-labels', 'Approve the label format?');
  const { page, push } = await scenario(ctx, [first]);
  await onCard(page, 'Seed catalog');
  await skip(page).click();
  await see(end(page));
  await push([prompt('approve-packets', 'Approve the packet format?')]);
  await step('the newer prompt appears while the address, turn and time stay the same', async () => {
    await onCard(page, 'Seed catalog');
    await hasText(focus(page), 'Approve the packet format?');
  });
}]);

roundJourneys.push(['A new draft holds the current card when the answer timer expires', async (ctx, step) => {
  const { page, push, post } = await scenario(ctx, room, { responses: { 'POST /api/message': {} } });
  await onCard(page, 'Seed catalog');
  await replyBox(page).fill('Would you verify the seed list?');
  const response = page.waitForResponse((result) => result.url().endsWith('/api/message'));
  await focusButton(page, 'Send').click();
  await (await response).finished();
  await post('/api/message');
  await page.clock.fastForward(5000);
  await push([alpha({ agent: laterReply() }), beta(), gamma()]);
  await replyBox(page).fill('One more change before we wrap up.');
  await page.clock.fastForward(30000);
  await step('the card and the new draft survive the timeout', async () => {
    await onCard(page, 'Seed catalog');
    assert.equal(await replyBox(page).inputValue(), 'One more change before we wrap up.');
  });
}]);

roundJourneys.push(['Snoozing a quiet fleet releases the urgent card skipped earlier', async (ctx, step) => {
  const other = beta();
  const first = alpha({ ...urgent, ...unread });
  const { page, push, post } = await scenario(ctx, [first, other], { responses: { 'POST /api/snooze': {} } });
  await onCard(page, 'Seed catalog');
  await focusButton(page, 'Skip for now').click();
  await onCard(page, 'Orchard map');
  await focusButton(page, 'Snooze').click();
  const dialog = page.getByRole('dialog');
  await button(dialog, '1 hour').click();
  await post('/api/snooze');
  await absent(dialog);
  await push([first, { ...other, snooze: { name: other.name, until: Date.now() + 60000 } }]);
  await step('the earlier urgent answer is available again', () => onCard(page, 'Seed catalog'));
}]);

roundJourneys.push(['After skipping both lead cards in one fleet, the Focus end screen says 2 cards left', async (ctx, step) => {
  const first = alpha(unread);
  const { page } = await scenario(ctx, [{ ...first, agents: [...first.agents, beta(unread).agents[0]] }]);
  await hasText(focus(page), /2 need you/);
  await focusButton(page, 'Skip for now').click();
  await focusButton(page, 'Skip for now').click();
  await step('the end screen says 2 cards left', () => see(focus(page).getByText('2 cards left', { exact: true })));
}]);
