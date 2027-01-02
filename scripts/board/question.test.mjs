import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spinnerOf } from './web/src/working.js';
import { afterReorder, afterShowing, afterSkip, awaitingAnswer, focusCompletion, focusEntry, focusFrame, followIdle, reopened, START, stayingWith, waitEnds, waitingKey } from './web/src/focus.js';
import { leftOut, sinceCleared, withoutProgress, addedRecord, canMarkUnneeded, firstLine, keepShown, needsYou, openQuestion, questionKey, removable, repliedKey, sentKey, waitsOnUser, withNothingRunning, withoutQuestion } from './web/src/question.js';

test('a reply that ends with a question in its own paragraph leaves that question open', () => {
  assert.equal(openQuestion('The close button is done.\n\nShould I build them in that order?'), 'Should I build them in that order?');
  assert.equal(openQuestion('Done.\n\n**Should I send your output to t1h8?**\n'), '**Should I send your output to t1h8?**');
});

test('a reply that asks something earlier but ends with a statement leaves no question open', () => {
  assert.equal(openQuestion('Should I? I did it anyway.\n\nIt is on the stable board.'), null);
  assert.equal(openQuestion('Here is the query:\n\n```sql\nselect 1 where a = ?\n```'), null);
  assert.equal(openQuestion(null), null);
});

// Agents as the board sends them. A finished reply is { text, at }.
const lead = (address, fields = {}) => ({ address, app: 'claude-code', state: 'done', unseen: false, reply: null, ...fields });
const fleet = (priority, agents, fields = {}) => ({ id: `tb${priority}`, priority, name: `fleet ${priority}`, snooze: null, agents, ...fields });

test('Needs you lists one Nothing running entry per fleet, in priority order, for the lead that replied last', () => {
  const fleets = [
    fleet(1, [lead('clay', { reply: { at: 1 } }), lead('glaze', { app: 'codex', reply: { at: 2 } })], { urgent: true }),
    fleet(2, [lead('rim-note', { unseen: true })]),
    fleet(3, [lead('potter')], { standing: { state: 'person', line: 'Waiting for the kiln slot' } }),
    fleet(4, [lead('added')]),
    fleet(5, [lead('prompt')], { worker_rows: [lead('helper-prompt', { state: 'blocked' })] }),
  ];
  const live = needsYou(fleets);
  const { needs } = keepShown(live, [addedRecord(fleets[3].agents[0], 1)], fleets);
  const round = withNothingRunning(needs, fleets);
  assert.deepEqual(round.map(({ agent, why }) => [agent.address, why]), [
    ['glaze', 'idle'], ['rim-note', 'answer'], ['potter', 'idle'], ['added', 'added'], ['helper-prompt', 'blocked'],
  ]);
  assert.deepEqual(needs.map(({ agent }) => agent.address), ['rim-note', 'added', 'helper-prompt']);
  assert.equal(spinnerOf(fleets[0], new Set(), fleets), null);
  assert.equal(focusEntry(round, START).need.agent.address, 'glaze');
});

test('Needs you omits Nothing running for fleets that are busy, snoozed, suspended, have a job due to run, or have no Claude or Codex lead', () => {
  const fleets = [
    fleet(0, [lead('overlord')], { overlord: true }),
    fleet(1, [lead('covered-clay')], { snooze: { until: null } }),
    fleet(2, [lead('suspended')], { suspended: {} }),
    fleet(3, [lead('shell', { app: 'bash' })]),
    fleet(4, [lead('working', { state: 'working' })]),
    fleet(5, [lead('waiting')], { worker_rows: [lead('worker', { state: 'working' })] }),
    fleet(6, [lead('wheel')], { standing: { state: 'waiting', by: 'firing-watch' }, worker_rows: [lead('firing-watch', { state: 'live' })] }),
    fleet(7, [lead('scheduled')]),
    fleet(8, [lead('paused-inventory')]),
    fleet(9, [lead('sample-request'), lead('handles')]),
    fleet(10, [lead('checking', { unseen: true, reply: { kind: 'checking' } })]),
    fleet(11, [lead('completed-inventory')]),
    fleet(12, [lead('mixing')], { standing: { state: 'user', by: 'mixing-watch' }, worker_rows: [lead('mixing-watch', { state: 'live' })] }),
    fleet(13, [lead('inventory', { background: 'count stock' })]),
  ];
  const jobs = [
    { state: 'on', next: 1, chat: { address: 'scheduled' } },
    { state: 'paused', next: 1, chat: { address: 'paused-inventory' } },
    { state: 'on', next: null, chat: { address: 'completed-inventory' } },
  ];
  const replied = new Set([repliedKey(fleets[9].agents[0])]);
  assert.deepEqual(withNothingRunning([], fleets, replied, jobs).map((n) => n.agent.address), ['paused-inventory', 'completed-inventory']);
});

test('Needs you lists a fleet waiting for another and names its dependency while work continues there', () => {
  const waiting = { state: 'waiting', line: 'Waiting for the glaze test', by: 'tb2' };
  const clay = fleet(1, [lead('clay', { unseen: true, reply: { kind: 'nothing', text: 'I started the glaze test in a fleet of its own.', at: 1 } })], { standing: waiting });
  const idleWith = (glaze) => {
    const fleets = [clay, glaze];
    const needs = needsYou(fleets, new Set(), new Set(), { hideNeedless: true });
    return withNothingRunning(needs, fleets).filter((n) => n.fleet === clay).map((n) => [n.agent.address, n.why, n.waitsFor]);
  };
  assert.deepEqual(idleWith(fleet(2, [lead('glaze', { state: 'working' })])), [['clay', 'idle', 'fleet 2']]);
  const question = lead('tiles', { unseen: true, reply: { text: 'Should I label the tiles?', at: 2, kind: 'ask' } });
  assert.deepEqual(idleWith(fleet(2, [question, lead('glaze', { state: 'working' })])), [['clay', 'idle', 'fleet 2']]);
  assert.deepEqual(idleWith(fleet(2, [question, lead('glaze')])), [['clay', 'idle', null]]);
  assert.deepEqual(idleWith(fleet(2, [lead('glaze')], { standing: { state: 'finished' } })), [['clay', 'idle', null]]);
  assert.deepEqual(idleWith(fleet(2, [lead('glaze')], { standing: { state: 'person' } })), [['clay', 'idle', null]]);
});

test('Pressing Got it shows the same fleet’s idle card when its workers are done and the next fleet’s card when a worker is still busy', () => {
  const fleets = [
    fleet(1, [
      lead('clay', { unseen: true, reply: { text: 'The clay tiles are numbered.', at: 1 } }),
      lead('glaze', { reply: { text: 'The sponge tray is dry.', at: 2 } }),
    ]),
    fleet(2, [lead('next', { unseen: true })]),
  ];
  const answered = new Set([questionKey(fleets[0].agents[0])]);
  const before = needsYou(fleets)[0];
  const round = withNothingRunning(needsYou(fleets, answered), fleets);
  const place = { ...START, current: 'clay', shown: 'clay' };
  const sameFleet = focusEntry(round, followIdle(place, [before], round)).need;
  assert.deepEqual([sameFleet.fleet.id, sameFleet.agent.address, sameFleet.why], [fleets[0].id, 'glaze', 'idle']);
  const busy = [{ ...fleets[0], worker_rows: [lead('wheel', { state: 'working' })] }, fleets[1]];
  const next = withNothingRunning(needsYou(busy, answered), busy);
  assert.equal(focusEntry(next, followIdle(place, [before], next)).need.agent.address, 'next');
});

test('Pressing Skip for now on an urgent fleet’s idle card returns to the fleet it interrupted', () => {
  const regular = fleet(1, [lead('bowls', { unseen: true })]);
  const agent = lead('kiln', { unseen: true });
  const urgent = fleet(2, [agent], { urgent: true });
  const fleets = [regular, urgent];
  const original = { ...START, current: 'bowls', shown: 'bowls' };
  const { need, interrupted } = focusEntry(needsYou(fleets), original);
  assert.equal(need.agent.address, 'kiln');
  const round = withNothingRunning(needsYou(fleets, new Set([questionKey(agent)])), fleets);
  const place = afterShowing(original, need, interrupted);
  const current = focusEntry(round, followIdle(place, [need, interrupted], round));
  assert.deepEqual([current.need.why, current.interrupted.agent.address], ['idle', 'bowls']);
  assert.equal(focusEntry(round, afterSkip(place, current.need, current.interrupted)).need.agent.address, 'bowls');
});

test('Pressing Got it keeps the pinned lead selected on its fleet’s idle card even when another lead replied later', () => {
  const first = lead('rims', { unseen: true, reply: { text: 'I measured the bowl rims.', at: 1 } });
  const last = lead('handles', { reply: { text: 'The handles are on the drying rack.', at: 2 } });
  const fleets = [fleet(1, [first, last])];
  const before = needsYou(fleets)[0];
  const round = withNothingRunning(needsYou(fleets, new Set([questionKey(first)])), fleets);
  const place = { ...START, current: 'rims', shown: 'rims' };
  const pinned = stayingWith(round, fleets, 'rims');
  const next = followIdle(place, [before], round, pinned);
  const { need, interrupted } = focusEntry(round, next, pinned);
  assert.equal(need.why, 'idle');
  assert.equal(need.agent, first);
  assert.equal(afterShowing(next, need, interrupted), place);
});

test('Pressing Skip for now on another fleet’s idle card goes to the next answer while the urgent fleet stays skipped', () => {
  const fleets = [
    fleet(1, [lead('next', { unseen: true })]),
    fleet(2, [lead('labels')]),
    fleet(3, [lead('kiln', { unseen: true })], { urgent: true }),
  ];
  const needs = needsYou(fleets);
  const round = withNothingRunning(needs, fleets);
  const idle = round.find((need) => need.why === 'idle');
  const skipped = afterSkip(START, round[0], null);
  const here = afterShowing(skipped, idle, null);
  assert.equal(focusEntry(round, afterSkip(here, idle, null)).need.agent.address, 'next');
});

test('Focus leaves an acknowledged card in its queue until the reply wait for another lead in that fleet ends', () => {
  const first = lead('clay', { unseen: true, reply: { text: 'The clay tiles are numbered.', at: 1 } });
  const last = lead('glaze', { reply: { text: 'The glaze samples are labelled.', at: 2 } });
  const fleets = [fleet(1, [first, last])];
  const before = needsYou(fleets);
  const round = withNothingRunning(needsYou(fleets, new Set([questionKey(first)])), fleets);
  assert.equal(round[0].agent.address, 'glaze');
  const idle = focusCompletion(before, round, round, new Map());
  const waiting = awaitingAnswer([], fleets, 'glaze');
  const afterSend = focusCompletion(round, [], [waiting], idle.finishing);
  assert.deepEqual(afterSend.left, []);
  assert.deepEqual(focusCompletion([waiting], [], [], afterSend.finishing).left, ['clay']);
});

test('Raising a Nothing running fleet above the current answer moves Focus to it', () => {
  const before = [fleet(1, [lead('rim-note', { unseen: true })], { id: 'a' }), fleet(2, [lead('drying-rack')], { id: 'b' })];
  const [a, b] = before;
  const fleets = [{ ...b, priority: 1 }, { ...a, priority: 2 }];
  const round = withNothingRunning(needsYou(fleets), fleets);
  const place = { ...START, current: 'rim-note', shown: 'rim-note' };
  assert.equal(focusEntry(round, afterReorder(place, round, fleets, ['a', 'b'])).need.agent.address, 'drying-rack');
});

test('A new answer replaces the idle card for the fleet already selected in Focus', () => {
  const a = fleet(1, [lead('rim-note', { unseen: true })]);
  const b = fleet(2, [lead('drying-rack')]);
  const before = withNothingRunning(needsYou([a, b]), [a, b]);
  const here = { ...START, current: 'drying-rack', shown: 'drying-rack' };
  assert.equal(focusEntry(before, here).need.why, 'idle');
  const answered = [a, { ...b, agents: [lead('drying-rack', { unseen: true })] }];
  const next = withNothingRunning(needsYou(answered), answered);
  assert.equal(focusEntry(next, here).need.agent.address, 'drying-rack');
  assert.equal(focusEntry(next, here).need.why, 'answer');
});

test('Snoozing a fleet removes its card from Focus if the user pinned it or is waiting for a reply', () => {
  const fleets = [fleet(1, [lead('covered-clay')], { snooze: { until: null } })];
  assert.equal(stayingWith([], fleets, 'covered-clay'), null);
  assert.equal(awaitingAnswer([], fleets, 'covered-clay'), null);
});

test('When a fleet wakes repeatedly, the same reply returns to "Needs you" each time and Got it clears it', () => {
  const agent = lead('tile-rack', { turn: 1, reply: { text: 'The display stands are packed.', at: 1, kind: 'nothing' } });
  const dismissed = new Set([questionKey(agent)]);
  const snoozed = [fleet(1, [agent], { snooze: { until: null } })];
  assert.deepEqual(needsYou(snoozed, dismissed), []);
  for (const wake_id of ['rack-morning', 'rack-afternoon']) {
    const woken = { ...agent, wake_id, woke_turn: 1, snooze_ended: true, unseen: true };
    const fleets = [fleet(1, [woken])];
    const options = { hideNeedless: true };
    const { needs, shown } = keepShown(needsYou(fleets, dismissed, new Set(), options), [], fleets, dismissed, options);
    assert.deepEqual(needs.map((n) => [n.why, n.text]), [['woken', 'The display stands are packed.']]);
    dismissed.add(needs[0].key);
    assert.deepEqual(keepShown(needsYou(fleets, dismissed), shown, fleets, dismissed).needs, []);
    const seen = [fleet(1, [{ ...woken, snooze_ended: false, unseen: false }])];
    assert.deepEqual(keepShown(needsYou(seen, dismissed), shown, seen, dismissed).needs, []);
  }
});

test('A fresh wake brings a reply back after Send, even when its text and turn are unchanged', () => {
  const reply = { text: 'The seed list is ready.', at: 42 };
  const agent = lead('catalog', { turn: 2, reply });
  const replied = new Set([repliedKey(agent)]);
  const woken = { ...agent, wake_id: 'catalog-wake', woke_turn: 2, snooze_ended: true };
  const fleets = [fleet(1, [woken])];
  assert.deepEqual(needsYou(fleets, new Set(), replied).map(({ why }) => why), ['answer']);
});

test('Sending a reply clears the original answer but a later wake still shows New answer without Got it', () => {
  const reply = { text: 'The seed list is ready.', at: 42 };
  const agent = lead('catalog', { unseen: true, turn: 2, reply });
  const dismissed = new Set([sentKey(questionKey(agent))]);
  assert.deepEqual(needsYou([fleet(1, [agent])], dismissed), []);
  const woken = { ...agent, wake_id: 'catalog-wake', woke_turn: 2, snooze_ended: true };
  assert.deepEqual(needsYou([fleet(1, [woken])], dismissed).map(({ why }) => why), ['answer']);
});

test('Opening the terminal before a wake reaches the board does not clear its wake reminder', () => {
  const reply = { text: 'The seed list is ready.', at: 42 };
  const agent = lead('catalog', { turn: 2, reply });
  const dismissed = new Set([questionKey(agent)]);
  const opened = { ...agent, wake_id: 'catalog-wake', woke_turn: 2, snooze_ended: false, unseen: false };
  const [entry] = needsYou([fleet(1, [opened])], dismissed);
  assert.equal(entry.why, 'woken');
  assert.deepEqual(needsYou([fleet(1, [opened])], new Set([...dismissed, questionKey(opened)])), []);
});

test('Changing a lead’s effort after its fleet wakes leaves the reply in "Needs you" until Got it', () => {
  for (const kind of ['news', 'nothing']) {
    const reply = { text: 'The firing chart is ready.', at: 1, kind };
    const agent = lead('chart', { turn: 1, reply });
    const dismissed = new Set([questionKey(agent)]);
    const wake = { wake_id: 'chart-wake', woke_turn: 1 };
    const woken = [fleet(1, [{ ...agent, ...wake, snooze_ended: true, unseen: true }])];
    const options = { hideNeedless: true };
    const { shown } = keepShown(needsYou(woken, dismissed, new Set(), options), [], woken, dismissed, options);
    const adjusted = [fleet(1, [{ ...agent, ...wake, turn: 2 }])];
    const { needs } = keepShown(needsYou(adjusted, dismissed, new Set(), options), shown, adjusted, dismissed, options);
    assert.deepEqual(needs.map(({ text, why, woken }) => [text, why, woken]), [[reply.text, 'woken', true]], kind);
    dismissed.add(needs[0].key);
    assert.deepEqual(keepShown(needsYou(adjusted, dismissed), shown, adjusted, dismissed).needs, []);
  }
});

test('Replying to a question that returned after a snooze clears it from "Needs you" until the lead answers again', () => {
  const reply = { text: 'The slip is mixed.\n\nWhich mold should I fill?', at: 1, kind: 'ask' };
  const agent = lead('molds', { turn: 1, reply, wake_id: 'mold-wake', woke_turn: 1 });
  const woken = [fleet(1, [{ ...agent, snooze_ended: true, unseen: true }])];
  const { needs, shown } = keepShown(needsYou(woken), [], woken);
  const replied = new Set([needs[0].key]);
  const ended = [fleet(1, [{ ...agent, turn: 2 }])];
  assert.deepEqual(keepShown(needsYou(ended, replied), shown, ended, replied).needs, []);
  const answered = [fleet(1, [{ ...agent, turn: 3, unseen: true, reply: { at: 3, text: 'The shallow mold held two cups.' } }])];
  assert.deepEqual(needsYou(answered, replied).map(({ text }) => text), ['The shallow mold held two cups.']);
});

test('When a busy fleet wakes, its next answer appears in "Needs you" when the lead finishes the turn', () => {
  const agent = lead('shelves', { turn: 1, reply: { text: 'The rack holds eight plates.', at: 1 } });
  const dismissed = new Set([questionKey(agent)]);
  const awake = { ...agent, wake_id: 'shelf-wake', woke_turn: 1, unseen: true };
  const working = [fleet(1, [{ ...awake, state: 'working', snooze_ended: true }])];
  assert.deepEqual(needsYou(working, dismissed), []);
  const stopped = [fleet(1, [{ ...awake, turn: 2, reply: { text: 'The repaired shelf holds twelve plates.', at: 2 } }])];
  assert.deepEqual(needsYou(stopped, dismissed).map(({ text }) => text), ['The repaired shelf holds twelve plates.']);
});

test('"Needs you" lists, highest priority first, a blocked or failed agent, an open question with the whole reply it ends, and an answer the user hasn\'t read', () => {
  const fleets = [
    fleet(3, [lead('t3', { unseen: true, reply: { text: 'All done.', at: 3 } })]),
    fleet(1, [lead('t1', { state: 'blocked', latest: 'Allow this command?' })]),
    fleet(2, [lead('t2', { reply: { text: 'Done.\n\nShip it?', at: 2 } })]),
    fleet(4, [lead('t4', { state: 'error' })]),
    fleet(5, [lead('t5', { reply: { text: 'Nothing to ask.', at: 5 } })]),
  ];
  assert.deepEqual(needsYou(fleets).map((n) => [n.agent.address, n.why, n.text, n.question]), [
    ['t1', 'blocked', 'Allow this command?', undefined],
    ['t2', 'question', 'Done.\n\nShip it?', 'Ship it?'],
    ['t3', 'answer', 'All done.', undefined],
    ['t4', 'error', null, undefined],
  ]);
});

test('"Needs you" lists a worker blocked on a prompt before its lead, but not a worker that answered, failed or works', () => {
  const approval = lead('w1', { state: 'blocked', latest: 'Approve?', prompt: { signature: 's' } });
  const workers = [lead('w0', { unseen: true, reply: { text: 'Done. Next?', at: 1 } }), lead('w2', { state: 'error' }), lead('w3', { state: 'working' }), approval];
  const waiting = fleet(2, [lead('t2', { unseen: true, reply: { text: 'Waiting on you in w1.', at: 2 } })], { worker_rows: workers });
  const fleets = [waiting, fleet(1, [lead('t1', { unseen: true, reply: { text: 'Done.', at: 3 } })])];
  assert.deepEqual(needsYou(fleets).map((n) => [n.agent.address, n.why, Boolean(n.worker)]), [['t1', 'answer', false], ['w1', 'blocked', true], ['t2', 'answer', false]]);
  assert.deepEqual(needsYou([{ ...waiting, snooze: { until: null } }]), []);
});

test("a blocked worker's entry goes once it's answered, and leaves its lead's in place", () => {
  const at = (state) => [fleet(1, [lead('t1', { unseen: true, reply: { text: 'Waiting.', at: 2 } })], { worker_rows: [lead('w1', { state })] })];
  const before = keepShown(needsYou(at('blocked')), [], at('blocked'));
  assert.deepEqual(before.needs.map((n) => n.agent.address), ['w1', 't1']);
  assert.deepEqual(before.shown.map((r) => r.address), ['t1']);
  assert.deepEqual(keepShown(needsYou(at('working')), before.shown, at('working')).needs.map((n) => n.agent.address), ['t1']);
});

test('staying with a worker keeps it shown after its prompt is answered', () => {
  const fleets = [fleet(1, [lead('t1')], { worker_rows: [lead('w1', { state: 'working' })] })];
  assert.equal(stayingWith([], fleets, 'w1').agent.address, 'w1');
});

test('"Needs you" leaves out snoozed fleets, and a question the user marked "Got it"', () => {
  const fleets = [
    fleet(1, [lead('t1', { reply: { text: 'Ship it?', at: 1 } })], { snooze: { until: null, name: 'fleet 1' } }),
    fleet(2, [lead('t2', { reply: { text: 'Ship it?', at: 2 } })]),
  ];
  assert.deepEqual(needsYou(fleets, new Set(['t2@2'])), []);
});

test("an agent working again has likely had its question answered, but the overlord's question stays while it works on other messages", () => {
  const fleets = [
    fleet(0, [lead('t0', { state: 'working', reply: { text: 'Which first?', at: 7 } })], { overlord: true }),
    fleet(1, [lead('t1', { state: 'working', reply: { text: 'Ship it?', at: 8 } })]),
  ];
  assert.deepEqual(needsYou(fleets).map((n) => [n.agent.address, n.why]), [['t0', 'question']]);
});

test('a reply shown under its question leaves the question out, since the question is shown on its own', () => {
  assert.equal(withoutQuestion('The close button is done.\n\nShould I build them in that order?'), 'The close button is done.');
  assert.equal(withoutQuestion('Ship it?'), '');
});

test('"Got it" takes the entry off "Needs you" at once, even while the server still counts that answer as unread', () => {
  const fleets = [
    fleet(1, [lead('t1', { unseen: true, reply: { text: 'Ship it?', at: 3 } })]),
    fleet(2, [lead('t2', { unseen: true, reply: { text: 'It shipped.', at: 4 } })]),
  ];
  assert.deepEqual(needsYou(fleets, new Set(['t1@3', 't2@4'])), []);
});

test('a newer answer from an agent whose earlier one the user marked "Got it" is listed again', () => {
  const fleets = [fleet(2, [lead('t2', { unseen: true, reply: { text: 'Now it is live.', at: 9 } })])];
  assert.deepEqual(needsYou(fleets, new Set(['t2@4'])).map((n) => [n.agent.address, n.why]), [['t2', 'answer']]);
});

test('a reply sent from "Needs you" takes the entry off at once, and it stays off until the agent does something new', () => {
  const asking = lead('t1', { reply: { text: 'Ship it?', at: 3 } });
  const failed = lead('t2', { state: 'error', latest: 'API Error: 500' });
  const replied = new Set([repliedKey(asking), repliedKey(failed)]);
  assert.deepEqual(needsYou([fleet(1, [asking]), fleet(2, [failed])], new Set(), replied), []);
  // It answered again, or failed again later: listed again.
  const answeredAgain = lead('t1', { reply: { text: 'Shipped. Tag it too?', at: 9 } });
  const failedAgain = { ...failed, since_ms: 99 };
  assert.deepEqual(needsYou([fleet(1, [answeredAgain]), fleet(2, [failedAgain])], new Set(), replied).map((n) => [n.agent.address, n.why]), [['t1', 'question'], ['t2', 'error']]);
});

// "Needs you" as the page shows it, given what it showed last time.
const shownNow = (fleets, shown = [], handled = new Set()) => keepShown(needsYou(fleets, handled), shown, fleets, handled);
const answered = (address, turn, text, fields = {}) => lead(address, { turn, unseen: true, reply: { text, at: 1000 + turn }, ...fields });

test('an answer stays in "Needs you" after Herdr counts it as read, until the user presses "Got it"', () => {
  const first = shownNow([fleet(1, [answered('t1', 25, 'Trays labelled.')])]);
  assert.deepEqual(first.needs.map((n) => [n.agent.address, n.why, n.text]), [['t1', 'answer', 'Trays labelled.']]);
  const read = [fleet(1, [answered('t1', 25, 'Trays labelled.', { unseen: false })])];
  const later = shownNow(read, first.shown);
  assert.deepEqual(later.needs.map((n) => [n.agent.address, n.why, n.text]), [['t1', 'answer', 'Trays labelled.']]);
  const gotIt = new Set([first.needs[0].key]);
  assert.deepEqual(shownNow(read, later.shown, gotIt).needs, []);
});

test("the overlord's question, with the reply it ends, stays in \"Needs you\" while it works on something else", () => {
  const overlord = (fields) => fleet(0, [lead('t0', { turn: 7, reply: { text: 'Done.\n\nShall I go on?', at: 50 }, ...fields })], { overlord: true });
  const first = shownNow([overlord({ state: 'done' })]);
  const busy = shownNow([overlord({ state: 'working', reply: { text: 'Reading the report', at: 60 } })], first.shown);
  assert.deepEqual(busy.needs.map((n) => [n.why, n.text, n.question, n.agent.state]), [['question', 'Done.\n\nShall I go on?', 'Shall I go on?', 'working']]);
});

test("an entry the user replied to from the board doesn't come back while the agent works on the reply", () => {
  const first = shownNow([fleet(1, [answered('t1', 3, 'Which branch?')])]);
  const replied = new Set([first.needs[0].key]);
  const working = [fleet(1, [answered('t1', 3, 'Which branch?', { state: 'working', unseen: false })])];
  assert.deepEqual(shownNow(working, first.shown, replied).needs, []);
});

test("a newer answer from the same agent takes the old entry's place, and an answer the user read in Herdr after moving on isn't kept", () => {
  const first = shownNow([fleet(1, [answered('t1', 3, 'Old answer.')])]);
  const newer = shownNow([fleet(1, [answered('t1', 4, 'New answer.')])], first.shown);
  assert.deepEqual(newer.needs.map((n) => n.text), ['New answer.']);
  const movedOn = shownNow([fleet(1, [answered('t1', 5, 'Read in Herdr.', { unseen: false })])], newer.shown);
  assert.deepEqual(movedOn.needs, []);
});

test('an answer stays in "Needs you" when the user changes the agent\'s effort before replying, which Herdr can count as a turn', () => {
  const read = answered('t1', 3, 'Here are the two options.', { unseen: false });
  const first = shownNow([fleet(1, [{ ...read, unseen: true }])]);
  const { needs } = shownNow([fleet(1, [{ ...read, turn: 4 }])], first.shown);
  assert.deepEqual(needs.map((n) => n.text), ['Here are the two options.']);
});

test('an entry leaves "Needs you" when its fleet closes, and one blocked on a prompt leaves once it is answered in Herdr', () => {
  const first = shownNow([fleet(1, [answered('t1', 3, 'Done.')]), fleet(2, [lead('t2', { state: 'blocked', latest: 'Allow?' })])]);
  assert.equal(first.needs.length, 2);
  assert.deepEqual(shownNow([fleet(2, [lead('t2', { state: 'working' })])], first.shown).needs, []);
});

test('a fleet the user adds to "Needs you" from its page shows its latest message, and stays while it works and answers again, until the user presses "Got it"', () => {
  const idle = answered('t1', 3, 'Draft is ready.', { unseen: false });
  const shown = [addedRecord(idle, 5000)];
  const first = shownNow([fleet(1, [idle])], shown);
  assert.deepEqual(first.needs.map((n) => [n.agent.address, n.why, n.text]), [['t1', 'added', 'Draft is ready.']]);
  const working = shownNow([fleet(1, [answered('t1', 3, 'Draft is ready.', { state: 'working', unseen: false })])], first.shown);
  assert.deepEqual(working.needs.map((n) => n.why), ['added']);
  // The user read its next answer in Herdr.
  const answeredAgain = [fleet(1, [answered('t1', 4, 'Second draft.', { unseen: false })])];
  const later = shownNow(answeredAgain, working.shown);
  assert.deepEqual(later.needs.map((n) => [n.why, n.text]), [['added', 'Second draft.']]);
  assert.deepEqual(shownNow(answeredAgain, later.shown, new Set([first.needs[0].key])).needs, []);
});

test("pressing a fleet's bell again takes off everything of that fleet's that 'Got it' can, and it can be added again", () => {
  const idle = answered('t1', 3, 'Draft is ready.', { unseen: false });
  const fleets = [
    fleet(1, [idle]),
    fleet(2, [answered('t2', 1, 'Done.'), answered('t3', 1, 'Done.\n\nShip it?'), lead('t4', { state: 'blocked' })]),
    fleet(3, [lead('t5', { state: 'error' })]),
  ];
  const { needs, shown } = shownNow(fleets, [addedRecord(idle, 5000)]);
  const off = (id) => removable(needs, id).map((n) => n.agent.address);
  assert.deepEqual([off('tb1'), off('tb2'), off('tb3')], [['t1'], ['t2', 't3'], []]);
  const handled = new Set(removable(needs, 'tb1').map((n) => n.key));
  const after = shownNow(fleets, shown, handled);
  assert.deepEqual(after.needs.map((n) => n.agent.address), ['t2', 't3', 't4', 't5']);
  const again = shownNow(fleets, [...after.shown, addedRecord(idle, 6000)], handled);
  assert.equal(again.needs[0].why, 'added');
});

test('a fleet the user added stays off "Needs you" while it is snoozed and comes back when it wakes, but leaves for good when it closes', () => {
  const agent = lead('t1', { turn: 2 });
  const shown = [addedRecord(agent, 5000)];
  const snoozed = shownNow([fleet(1, [agent], { snooze: { until: 9e12 } })], shown);
  assert.deepEqual(snoozed.needs, []);
  assert.deepEqual(shownNow([fleet(1, [agent])], snoozed.shown).needs.map((n) => n.why), ['added']);
  const closed = shownNow([fleet(2, [lead('t2')])], snoozed.shown);
  assert.deepEqual(closed.needs, []);
  assert.deepEqual(shownNow([fleet(1, [agent])], closed.shown).needs, []);
});

test('kept entries keep priority order with new ones', () => {
  const first = shownNow([fleet(3, [answered('t3', 1, 'Three.')])]);
  const both = shownNow([fleet(1, [answered('t1', 1, 'One.')]), fleet(3, [answered('t3', 1, 'Three.', { unseen: false })])], first.shown);
  assert.deepEqual(both.needs.map((n) => n.text), ['One.', 'Three.']);
  assert.equal(both.needs[1].key, questionKey(answered('t3', 1, 'Three.')));
});

test("a folded entry shows the message's first line of prose, without markdown marks or code", () => {
  assert.equal(firstLine('**Request changes.** See [the report](/r/x.md) and `PR 12`.\n\nMore.'), 'Request changes. See the report and PR 12.');
  assert.equal(firstLine('\n## The ask\n- first point'), 'The ask');
  assert.equal(firstLine('```\nnpm test\n```\n> Quoted answer'), 'Quoted answer');
  assert.equal(firstLine(null), '');
});

test("the overlord's reply to notes that agents exited normally isn't listed as a new answer, but its question still is", () => {
  const quiet = (text) => ({ text, at: 1, quiet: true });
  const fleets = [
    fleet(0, [lead('t0', { unseen: true, reply: quiet('Noted.') })], { overlord: true }),
    fleet(1, [lead('t1', { unseen: true, reply: quiet('Worker t9 finished.') })]),
  ];
  assert.deepEqual(needsYou(fleets).map((n) => [n.agent.address, n.why]), [['t1', 'answer']]);
  const asking = [fleet(0, [lead('t0', { unseen: true, reply: quiet('It exited.\n\nShould I reopen it?') })], { overlord: true })];
  assert.deepEqual(needsYou(asking).map((n) => n.why), ['question']);
});

test("an unread answer from the overlord stays on \"Needs you\" after it quietly answers a note that an agent exited", () => {
  const before = [fleet(0, [lead('t0', { unseen: true, turn: 5, reply: { text: 'The board is promoted.', at: 1 } })], { overlord: true })];
  const first = keepShown(needsYou(before), [], before);
  const after = [fleet(0, [lead('t0', { unseen: true, turn: 6, reply: { text: 'Noted.', at: 2, quiet: true } })], { overlord: true })];
  const { needs } = keepShown(needsYou(after), first.shown, after);
  assert.deepEqual(needs.map((n) => [n.agent.address, n.why, n.text]), [['t0', 'answer', 'The board is promoted.']]);
});

// Focus mode goes through "Needs you" one entry at a time.
const needFrom = (address, priority) => ({ fleet: { priority }, agent: { address }, why: 'answer' });
// The skips of these agents' entries, as focus mode keeps them.
const skipsOf = (...addresses) => addresses.map((address) => waitingKey(needFrom(address)));

const selectedCard = (needs, current, skipped) => focusEntry(needs, { ...START, current, shown: current, skipped }).need;

test('focus mode starts on the highest-priority entry in "Needs you"', () => {
  assert.equal(selectedCard([needFrom('t2', 2), needFrom('t5', 5)], null, []).agent.address, 't2');
});

test('focus mode stays on the entry it shows while that entry still needs the user, even when a higher-priority one arrives', () => {
  assert.equal(selectedCard([needFrom('t1', 1), needFrom('t5', 5)], 't5', []).agent.address, 't5');
});

test('once the user deals with the entry focus mode shows, it moves to whichever entry is then highest', () => {
  assert.equal(selectedCard([needFrom('t1', 1), needFrom('t2', 2)], 't5', []).agent.address, 't1');
});

test('Skipping the last fleet ends the round until the user goes round again', () => {
  const needs = [needFrom('t1', 1), needFrom('t2', 2), needFrom('t3', 3)];
  let place = START;
  for (const entry of needs) {
    const { need } = focusEntry(needs, place);
    assert.equal(need, entry);
    place = afterSkip(place, need, null);
  }
  assert.equal(focusEntry(needs, place).need, null);
  assert.equal(focusEntry(needs, reopened(place, needs)).need, null);
  assert.equal(focusEntry(needs, START).need, needs[0]);
});

test('Focus shows the first urgent fleet in order and keeps it open after Got it', () => {
  const urgent = (why, address, priority) => {
    const need = needFrom(address, priority);
    return { ...need, why, fleet: { ...need.fleet, id: address, urgent: true } };
  };
  const first = urgent('answer', 'catalog', 1);
  const idle = urgent('idle', 'catalog', 1);
  const second = urgent('answer', 'orchard', 2);
  assert.equal(focusEntry([idle, second], START).need, idle);
  const place = afterShowing(START, first, null);
  assert.equal(focusEntry([idle, second], place).need, idle);
});

test('An urgent fleet added as a reminder does not interrupt an open answer', () => {
  const current = needFrom('catalog-lead', 3);
  const added = { ...needFrom('orchard-lead', 1), why: 'added', fleet: { urgent: true, priority: 1 } };
  const place = afterShowing(START, current, null);
  assert.deepEqual(focusEntry([added, current], place), { need: current, interrupted: null });
  assert.equal(focusEntry([added, current], afterSkip(place, current, null)).need, added);
});

test('Closing an urgent Nothing running fleet shows the next urgent card and removes the closed card’s saved skip', () => {
  const entry = (id, priority, why) => ({
    ...needFrom(id + '-lead', priority), fleet: { id, priority, urgent: true, agents: [] }, why,
  });
  const first = entry('catalog', 1, 'idle');
  const second = entry('orchard', 2, 'idle');
  const third = entry('compost', 3, 'answer');
  const fromSkip = afterSkip(START, second, null);
  const place = afterShowing({ ...fromSkip, skipped: [waitingKey(first), ...fromSkip.skipped] }, first, null);
  const show = (round, options = {}) => focusFrame({
    place, round, fleets: round.map((need) => need.fleet), open: [first], finishing: new Map(), ...options,
  });
  const handled = [{ id: first.fleet.id, afterCard: true }];
  const assertSelection = (frame) => {
    assert.equal(frame.need, second);
    assert.equal(frame.place.shown, second.agent.address);
    assert.equal(frame.place.current, second.agent.address);
    assert.equal(frame.interrupted, null);
    assert.deepEqual(frame.place.skipped, [waitingKey(second)]);
  };
  assertSelection(show([second, third], { handled }));
  const actionFirst = show([first, second, third], { handled });
  assert.equal(actionFirst.need, first);
  assertSelection(show([second, third], { place: actionFirst.place, finishing: actionFirst.finishing }));
  const rosterFirst = show([second, third]);
  assert.equal(rosterFirst.need, third);
  const afterAction = show([second, third], { place: rosterFirst.place, open: rosterFirst.here, handled });
  assert.equal(afterAction.need, third);
  assert.equal(afterAction.place.shown, third.agent.address);
  assert.deepEqual(afterAction.place.skipped, [waitingKey(second)]);
  assert.deepEqual(afterAction.place.skippedUrgent, []);
});

test("an entry that arrives after the user skipped others comes before them, in priority order", () => {
  const needs = [needFrom('t1', 1), needFrom('t2', 2), needFrom('t4', 4)];
  assert.equal(selectedCard(needs, null, skipsOf('t1', 't2')).agent.address, 't4');
});

// What focus mode shows after the fleets go from one order to another. Fleet
// "a" is led by agent "a"; the ones in `needing` need the user.
const focusAfter = (before, after, needing, { current, skipped = [] }) => {
  const fleets = after.map((id, i) => ({ id, priority: i + 1, agents: [{ address: id }] }));
  const needs = fleets.filter((f) => needing.includes(f.id)).map((f) => ({ fleet: f, agent: f.agents[0], why: 'answer' }));
  const place = afterReorder({ current, skipped: skipsOf(...skipped) }, needs, fleets, before);
  return selectedCard(needs, place.current, place.skipped).agent.address;
};

test('moving a fleet that needs the user above the one focus mode shows moves focus to it', () => {
  assert.equal(focusAfter(['a', 'b', 'c'], ['c', 'a', 'b'], ['a', 'b', 'c'], { current: 'a' }), 'c');
});

test('moving the fleet focus mode shows down moves focus to the highest one now above it', () => {
  assert.equal(focusAfter(['a', 'b', 'c'], ['b', 'c', 'a'], ['a', 'b', 'c'], { current: 'a' }), 'b');
});

test('a skipped fleet that the user moves up is no longer skipped, while the others stay skipped', () => {
  assert.equal(focusAfter(['a', 'b', 'c'], ['b', 'a', 'c'], ['a', 'b', 'c'], { current: 'c', skipped: ['a', 'b'] }), 'b');
});

test('moving one fleet down leaves the skipped fleets it passes skipped', () => {
  assert.equal(focusAfter(['a', 'b', 'c', 'd', 'e'], ['b', 'c', 'd', 'e', 'a'], ['b', 'c', 'd', 'e'], { current: null, skipped: ['a', 'b', 'c'] }), 'd');
  assert.equal(focusAfter(['a', 'b', 'c', 'd'], ['a', 'c', 'd', 'b'], ['a', 'b', 'c', 'd'], { current: 'b', skipped: ['a', 'c'] }), 'd');
});

test('focus mode opened again keeps the skips whose entries still need the user, and starts at the highest of the others', () => {
  const needs = [needFrom('t1', 1), needFrom('t2', 2), needFrom('t3', 3)];
  const place = reopened({ skipped: skipsOf('t2', 'gone', 't1'), skippedUrgent: ['gone'] }, needs);
  assert.deepEqual([place.skipped, place.skippedUrgent], [skipsOf('t2', 't1'), []]);
  assert.equal(selectedCard(needs, place.current, place.skipped).agent.address, 't3');
  assert.deepEqual(reopened(null, needs), START);
});

test('an urgent fleet the user skipped does not take over again when focus mode is opened again', () => {
  const urgent = needFrom('t2', 2);
  const needs = [needFrom('t1', 1), { ...urgent, fleet: { ...urgent.fleet, urgent: true } }];
  const place = reopened(afterSkip(START, needs[1], null), needs);
  assert.equal(focusEntry(needs, place).need.agent.address, 't1');
});

test('focus mode stays on its entry when a reorder puts nothing that needs the user above it', () => {
  assert.equal(focusAfter(['a', 'b', 'c', 'd'], ['a', 'b', 'd', 'c'], ['a', 'b', 'c', 'd'], { current: 'b', skipped: ['a'] }), 'b');
  assert.equal(focusAfter(['a', 'b', 'c'], ['c', 'a', 'b'], ['a', 'b'], { current: 'a' }), 'a');
});

test('a fleet that opens or closes is not a reorder, so focus mode stays on its entry', () => {
  assert.equal(focusAfter(['a', 'b', 'c'], ['new', 'b', 'c'], ['new', 'b', 'c'], { current: 'c' }), 'c');
});

test('focus mode shows nothing once "Needs you" is empty', () => {
  assert.equal(selectedCard([], 't1', ['t1']), null);
});

test('staying with an agent shows its "Needs you" entry while it has one', () => {
  const needs = [needFrom('t1', 1), needFrom('t5', 5)];
  assert.equal(stayingWith(needs, [], 't5'), needs[1]);
});

test('staying with an agent keeps showing it after the user deals with it, as it is now', () => {
  const agent = lead('t5', { state: 'working', reply: { text: 'On it.', at: 9 } });
  const shown = stayingWith([needFrom('t1', 1)], [fleet(1, [lead('t1')]), fleet(5, [agent])], 't5');
  assert.equal(shown.agent, agent);
  assert.equal(shown.why, 'stay');
  assert.equal(shown.text, 'On it.');
});

test('staying ends when the agent is gone, and does nothing when the user stays with no one', () => {
  assert.equal(stayingWith([needFrom('t1', 1)], [fleet(1, [lead('t1')])], 't5'), null);
  assert.equal(stayingWith([needFrom('t1', 1)], [fleet(1, [lead('t1')])], null), null);
});

// Focus mode open while the fleets change. A fleet here is { id, urgent, turn,
// state }, led by the agent of the same name, whose answer to that turn the
// user hasn't read; `pinned` is the agent the user stays with.
const focusMode = (pinned = null) => {
  let place = START;
  let listed = [];
  let now = null;
  let wait = null;
  let seenOrder;
  let handled;
  let open = [];
  let finishing = new Map();
  let round = [];
  const dealt = new Set();
  const replied = new Set();
  return {
    show(...states) {
      const fleets = states.map(({ id, urgent = false, turn = 1, state = 'done' }, i) => fleet(i + 1, [answered(id, turn, `Answer ${turn}.`, { state })], { id, urgent }));
      const { needs, shown } = keepShown(needsYou(fleets, dealt, replied), listed, fleets, dealt);
      listed = shown;
      round = withNothingRunning(needs, fleets, replied);
      const frame = () => focusFrame({ place, round, fleets, stay: pinned, wait, open, finishing, seenOrder, handled });
      now = frame();
      handled = undefined;
      place = now.place;
      open = now.here;
      finishing = now.finishing;
      seenOrder = now.order;
      if (wait?.over || (wait && !now.awaited)) wait = null;
      return now.need?.agent.address;
    },
    // The user writes to the agent shown, and focus waits for its answer.
    write() {
      dealt.add(now.need.key);
      replied.add(repliedKey(now.need.agent));
      if (pinned !== now.need.agent.address) wait = { address: now.need.agent.address, until: 30_000 };
    },
    gotIt() {
      dealt.add(now.need.key);
    },
    stayHere() {
      pinned = now.need.agent.address;
      wait = null;
    },
    unpin() {
      pinned = null;
    },
    timeUp() {
      if (wait) wait = { ...wait, over: true };
    },
    interrupted: () => now.interrupted?.agent.address ?? null,
    reason: () => now.need?.why,
    skip() {
      if (now.waitsHere) wait = null;
      if (!now.interrupted) pinned = null;
      place = now.afterMovingOn;
    },
    // The user deals with the entry shown, which leaves these states.
    finish(...states) {
      handled = [{ id: now.need.fleet.id, afterCard: true }];
      const shown = this.show(...states);
      return { shown, interrupted: now.interrupted?.agent.address ?? null };
    },
  };
};
const working = (id, fields = {}) => ({ id, state: 'working', ...fields });

const afterSkippingUrgent = () => {
  const focus = focusMode();
  const other = [{ id: 'pegboard' }, { id: 'kiln-alarm', urgent: true }];
  const show = (state = 'done') => focus.show({ id: 'porcelain', state }, ...other);
  assert.equal(show(), 'kiln-alarm');
  focus.skip();
  assert.equal(show(), 'porcelain');
  return { focus, show };
};

test('focus returns to a skipped urgent fleet when the reply timer for another fleet expires', () => {
  const { focus, show } = afterSkippingUrgent();
  focus.write();
  assert.equal(show('working'), 'porcelain');
  assert.equal(focus.reason(), 'sent');
  focus.timeUp();
  assert.equal(show('working'), 'kiln-alarm');
});

test('Focus returns to a skipped urgent fleet after the user replies to another fleet’s pinned lead and unpins it', () => {
  const { focus, show } = afterSkippingUrgent();
  focus.stayHere();
  focus.write();
  assert.equal(show('working'), 'porcelain');
  assert.equal(focus.reason(), 'stay');
  focus.unpin();
  assert.equal(show('working'), 'kiln-alarm');
});

test('focus returns to a skipped urgent fleet after "Got it" on another fleet’s answer and "Skip for now" on that fleet’s idle card', () => {
  const { focus, show } = afterSkippingUrgent();
  focus.gotIt();
  assert.equal(show(), 'porcelain');
  assert.equal(focus.reason(), 'idle');
  focus.skip();
  assert.equal(show(), 'kiln-alarm');
});

test('While waiting for a reply after messaging another fleet’s idle card, Move on now brings back the skipped urgent fleet', () => {
  const { focus, show } = afterSkippingUrgent();
  focus.gotIt();
  assert.equal(show(), 'porcelain');
  assert.equal(focus.reason(), 'idle');
  focus.write();
  assert.equal(show('working'), 'porcelain');
  assert.equal(focus.reason(), 'sent');
  focus.skip();
  assert.equal(show('working'), 'kiln-alarm');
});

test('After messaging another fleet from its pinned idle card, unpinning brings back the skipped urgent fleet', () => {
  const { focus, show } = afterSkippingUrgent();
  focus.gotIt();
  assert.equal(show(), 'porcelain');
  focus.stayHere();
  focus.write();
  assert.equal(show('working'), 'porcelain');
  assert.equal(focus.reason(), 'stay');
  focus.unpin();
  assert.equal(show('working'), 'kiln-alarm');
});

test('focus mode switches to an urgent fleet as soon as its agent is ready for the user, and afterwards goes back to the entry it was on', () => {
  const focus = focusMode();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, working('u', { urgent: true })), 'a');
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, { id: 'u', urgent: true }), 'u');
  // The user replies to it; a fleet above the one they were on answers meanwhile.
  assert.equal(focus.show({ id: 'new' }, { id: 'a' }, { id: 'b' }), 'a');
});

test('focus mode switches to a fleet already waiting on the user when it is marked urgent', () => {
  const focus = focusMode();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }), 'a');
  assert.equal(focus.show({ id: 'a' }, { id: 'b', urgent: true }), 'b');
});

test('an urgent fleet takes over even from the agent the user stays with, and focus mode goes back to that agent afterwards', () => {
  const focus = focusMode('a');
  assert.equal(focus.show(working('a'), { id: 'b' }, working('u', { urgent: true })), 'a');
  assert.equal(focus.show(working('a'), { id: 'b' }, { id: 'u', urgent: true }), 'u');
  assert.equal(focus.show(working('a'), { id: 'b' }), 'a');
});

test('a second urgent fleet waits until the user has dealt with the first, then comes before the entry focus mode was on', () => {
  const focus = focusMode();
  focus.show({ id: 'a' }, working('u1', { urgent: true }), working('u2', { urgent: true }));
  assert.equal(focus.show({ id: 'a' }, working('u1', { urgent: true }), { id: 'u2', urgent: true }), 'u2');
  assert.equal(focus.show({ id: 'a' }, { id: 'u1', urgent: true }, { id: 'u2', urgent: true }), 'u2');
  assert.equal(focus.show({ id: 'a' }, { id: 'u1', urgent: true }), 'u1');
  assert.equal(focus.show({ id: 'a' }), 'a');
});

test("a skip covers only the answer the user skipped: the agent's next one takes its place by priority, also when focus mode is opened again", () => {
  const needsAt = (turn) => shownNow([fleet(1, [answered('a', turn, `Answer ${turn}.`)]), fleet(2, [answered('b', 1, 'Answer 1.')])]).needs;
  const place = afterSkip(START, needsAt(1)[0], null);
  const shownIn = (from, needs) => focusEntry(needs, from).need.agent.address;
  assert.equal(shownIn(place, needsAt(1)), 'b');
  assert.equal(shownIn(reopened(place, needsAt(1)), needsAt(1)), 'b');
  assert.equal(shownIn(place, needsAt(2)), 'a');
  assert.equal(shownIn(reopened(place, needsAt(2)), needsAt(2)), 'a');
});

test("a new answer from a skipped agent waits until the user is done with the entry they're on", () => {
  const focus = focusMode();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, { id: 'c' }), 'a');
  focus.skip();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, { id: 'c' }), 'b');
  assert.equal(focus.show({ id: 'a', turn: 2 }, { id: 'b' }, { id: 'c' }), 'b');
  assert.equal(focus.show({ id: 'a', turn: 2 }, { id: 'c' }), 'a');
});

test('an urgent fleet that is still on "Needs you" doesn\'t take over while its agent is busy with something else', () => {
  // Listed on another page before it was marked, and busy again since.
  const agent = answered('u', 1, 'Answer 1.', { state: 'working' });
  const fleets = [fleet(1, [answered('b', 1, 'Answer 1.')]), fleet(2, [agent], { urgent: true })];
  const before = keepShown(needsYou([fleet(2, [answered('u', 1, 'Answer 1.')])]), [], [fleet(2, [agent])]).shown;
  const { needs } = keepShown(needsYou(fleets), before, fleets);
  assert.deepEqual(needs.map((n) => n.agent.address).sort(), ['b', 'u']);
  assert.equal(focusEntry(needs, { ...START, current: 'b', shown: 'b' }, null).need.agent.address, 'b');
});

test("'Skip for now' on an urgent fleet goes back to the entry focus mode was on, until that fleet's agent has something new", () => {
  const focus = focusMode();
  focus.show({ id: 'a' }, { id: 'b' });
  const waiting = [{ id: 'a' }, { id: 'b' }, { id: 'u', urgent: true }];
  assert.equal(focus.show(...waiting), 'u');
  focus.skip();
  assert.equal(focus.show(...waiting), 'a');
  assert.equal(focus.show(...waiting), 'a');
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, { id: 'u', urgent: true, turn: 2 }), 'u');
});

test('an urgent fleet the user skipped comes back once they finish another entry, not when they only skip others', () => {
  const focus = focusMode();
  const u = { id: 'u', urgent: true };
  focus.show({ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' });
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, u), 'u');
  focus.skip();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, u), 'a');
  focus.skip();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, u), 'b');
  assert.deepEqual(focus.finish({ id: 'a' }, { id: 'c' }, { id: 'd' }, u), { shown: 'u', interrupted: null });
  // Skipped again, it lets the user finish one more; "a" is still skipped.
  focus.skip();
  assert.equal(focus.show({ id: 'a' }, { id: 'c' }, { id: 'd' }, u), 'c');
  assert.deepEqual(focus.finish({ id: 'a' }, { id: 'd' }, u), { shown: 'u', interrupted: null });
  assert.deepEqual(focus.finish({ id: 'a' }, { id: 'd' }), { shown: 'd', interrupted: null });
});

test('taking the urgent mark off the fleet that took over leaves focus mode on it until the user has dealt with it, then goes back to the entry it was on', () => {
  for (const pinned of [null, 'b']) {
    const focus = focusMode(pinned);
    assert.equal(focus.show(working('u', { urgent: true }), working('a'), { id: 'b' }), 'b');
    assert.equal(focus.show({ id: 'u', urgent: true }, working('a'), { id: 'b' }), 'u');
    assert.equal(focus.show({ id: 'u' }, working('a'), { id: 'b' }), 'u');
    assert.equal(focus.show({ id: 'u' }, { id: 'a' }, { id: 'b' }), 'u');
    assert.equal(focus.show({ id: 'a' }, { id: 'b' }), 'b');
  }
});

test("'Skip for now' still leaves a fleet that took over once its urgent mark is off, and another urgent fleet still takes over from it", () => {
  const takenOver = () => {
    const focus = focusMode();
    focus.show({ id: 'a' }, working('u', { urgent: true }));
    focus.show({ id: 'a' }, { id: 'u', urgent: true });
    assert.equal(focus.show({ id: 'a' }, { id: 'u' }), 'u');
    return focus;
  };
  const skipping = takenOver();
  skipping.skip();
  assert.equal(skipping.show({ id: 'a' }, { id: 'u' }), 'a');
  assert.equal(takenOver().show({ id: 'a' }, { id: 'u' }, { id: 'v', urgent: true }), 'v');
});

test('"Needs you" lists the urgent fleets by priority, then the others by priority, including answers the user has since read in Herdr', () => {
  const fleets = (unseen) => [
    fleet(1, [answered('t1', 1, 'One.')]),
    fleet(2, [answered('t2', 1, 'Two.', { unseen })], { urgent: true }),
    fleet(3, [answered('t3', 1, 'Three.')]),
    fleet(4, [answered('t4', 1, 'Four.')], { urgent: true }),
  ];
  const first = shownNow(fleets(true));
  assert.deepEqual(first.needs.map((n) => n.agent.address), ['t2', 't4', 't1', 't3']);
  assert.deepEqual(shownNow(fleets(false), first.shown).needs.map((n) => n.agent.address), ['t2', 't4', 't1', 't3']);
});

test("a scheduled run isn't listed while it runs or when it found nothing, but is when it waits on the user or failed", () => {
  const listed = (fields) => needsYou([fleet(1, [lead('t1', { turn: 2, unseen: true, reply: { text: 'Shall I go on?', at: 2 }, ...fields })])]).length;
  assert.equal(listed({}), 1);
  assert.equal(listed({ scheduled: 'running', unseen: false }), 0);
  assert.equal(listed({ scheduled: 'quiet', unseen: false }), 0);
  assert.equal(listed({ scheduled: 'running', state: 'blocked' }), 1);
  assert.equal(listed({ scheduled: 'running', state: 'error' }), 1);
});

test("an answer already listed stays listed while a scheduled run goes on in the same chat and after one that found nothing", () => {
  const before = [fleet(1, [lead('t1', { turn: 2, unseen: true, reply: { text: 'All done.', at: 2 } })])];
  const first = keepShown(needsYou(before), [], before);
  const after = (fields) => [fleet(1, [lead('t1', { turn: 3, reply: { text: 'Nothing new.', at: 3 }, ...fields })])];
  const listed = (fleets) => keepShown(needsYou(fleets), first.shown, fleets).needs.map((n) => n.text);
  assert.deepEqual(listed(after({ scheduled: 'quiet' })), ['All done.']);
  assert.deepEqual(listed(after({ scheduled: 'running' })), ['All done.']);
  assert.deepEqual(listed(after({})), []);
});

test("Didn't need me is offered on an agent's reply, with or without a question, and nothing else", () => {
  assert.equal(canMarkUnneeded('answer'), true);
  assert.equal(canMarkUnneeded('question'), true);
  for (const why of ['added', 'blocked', 'error', 'stay']) assert.equal(canMarkUnneeded(why), false, why);
});

// A lead with a new answer the board's model has read (needless.mjs).
const judgedLead = (turn, kind, fields = {}) => lead('t1', { unseen: true, turn, reply: { text: `reply ${turn}`, at: turn, user_at: null, kind }, ...fields });
const hiding = { hideNeedless: true };

test('with the setting on, a new answer that says nothing needs the user is not listed, nor one still being read; anything else is', () => {
  const listed = (kind, options, fields) => needsYou([fleet(1, [judgedLead(5, kind, fields)])], new Set(), new Set(), options).length;
  assert.deepEqual(['nothing', 'settled', 'checking', 'ask', 'news', undefined].map((kind) => listed(kind, hiding)), [0, 0, 0, 1, 1, 1]);
  assert.equal(listed('nothing', {}), 1);
  assert.equal(listed('nothing', hiding, { snooze_ended: true }), 1);
  assert.equal(listed('nothing', hiding, { state: 'blocked' }), 1);
});

test('the fleets left out are those whose new answer says nothing needs the user', () => {
  const fleets = [fleet(1, [judgedLead(5, 'nothing')]), fleet(2, [lead('t2', { unseen: true, reply: { text: 'x', at: 1, kind: 'news' } })]), fleet(3, [lead('t3', { unseen: true, reply: { text: 'x', at: 1, kind: 'checking' } })])];
  assert.deepEqual(leftOut(fleets).map((o) => [o.fleet.id, o.text]), [['tb1', 'reply 5']]);
  assert.deepEqual(leftOut(fleets, new Set(['t1@5'])), []);
});

test("progress doesn't push out what still waits for the user, unless it settles an earlier request or they've written since", () => {
  const after = (firstKind, reply, options = hiding) => {
    const before = [fleet(1, [judgedLead(5, firstKind)])];
    const { shown } = keepShown(needsYou(before, new Set(), new Set(), options), [], before, new Set(), options);
    const now = [fleet(1, [judgedLead(6, 'nothing', { reply: { text: 'reply 6', at: 6, user_at: null, kind: 'nothing', ...reply } })])];
    return keepShown(needsYou(now, new Set(), new Set(), options), shown, now, new Set(), options).needs.map((n) => n.text);
  };
  assert.deepEqual(after('news'), ['reply 5']);
  assert.deepEqual(after('ask'), ['reply 5']);
  assert.deepEqual(after('ask', { kind: 'settled' }), []);
  assert.deepEqual(after('news', { kind: 'settled' }), ['reply 5']);
  // While it's being read, whatever was listed stays.
  assert.deepEqual(after('ask', { kind: 'checking' }), ['reply 5']);
  // The user has written to the agent since, so they've dealt with it.
  assert.deepEqual(after('news', { user_at: 6 }), []);
  // With the setting off, the newer answer takes its place.
  assert.deepEqual(after('news', {}, {}), ['reply 6']);
});

test('turning the setting on takes off an entry already listed, and turning it off brings it back', () => {
  const fleets = [fleet(1, [judgedLead(5, 'nothing')])];
  const off = keepShown(needsYou(fleets), [], fleets);
  assert.equal(off.needs.length, 1);
  const on = keepShown(needsYou(fleets, new Set(), new Set(), hiding), off.shown, fleets, new Set(), hiding);
  assert.equal(on.needs.length, 0);
  assert.equal(keepShown(needsYou(fleets), on.shown, fleets).needs.length, 1);
});

test("the overlord's reply is cut to what it said since the user last dealt with its entry", () => {
  const parts = [{ text: 'one', at: 1 }, { text: 'two', at: 2 }, { text: 'three', at: 3 }];
  const fleets = [fleet(0, [lead('t1', { reply: { text: 'one, two and three', at: 3, parts } })], { overlord: true })];
  const reply = (...keys) => sinceCleared(fleets, new Set(keys))[0].agents[0].reply;
  assert.equal(reply().text, 'one, two and three');
  assert.equal(reply('t1@1').text, 'two\n\n---\n\nthree');
  assert.equal(reply('t1@1', 't1@2', 't9@3').text, 'three');
  assert.equal(reply('t1@2').cleared_at, 2);
  assert.equal(reply('t1@3').text, 'one, two and three');
});

test('a request the page never showed is listed once only progress follows it, until dealt with', () => {
  const pending = { text: 'Done.\n\nShip it?', at: 4, asks: true };
  const now = (kind, extra = {}) => [fleet(1, [judgedLead(5, kind, { reply: { text: 'reply 5', at: 5, user_at: null, kind, pending, ...extra } })])];
  const listed = (fleets, dealt = new Set()) => keepShown(needsYou(fleets, dealt, new Set(), hiding), [], fleets, dealt, hiding).needs.map((n) => [n.why, n.question, n.key, n.at]);
  assert.deepEqual(listed(now('nothing')), [['question', 'Ship it?', 't1@4', 4]]);
  assert.deepEqual(listed(now('nothing'), new Set(['t1@4'])), []);
  assert.deepEqual(listed(now('settled')), []);
  assert.deepEqual(listed(now('nothing', { user_at: 5 })), []);
});

test("progress is taken out of the overlord's reply, and an entry with nothing else isn't listed", () => {
  const board = (...kinds) => [fleet(0, [lead('t1', { unseen: true, reply: { text: 'all', at: kinds.length, parts: kinds.map((kind, i) => ({ text: `part ${i + 1}`, at: i + 1, kind })) } })], { overlord: true })];
  const listed = (...kinds) => needsYou(withoutProgress(board(...kinds)), new Set(), new Set(), hiding).map((n) => [n.text, questionKey(n.agent)]);
  assert.deepEqual(listed('news', 'nothing', 'ask', 'checking'), [['part 1\n\n---\n\npart 3', 't1@3']]);
  assert.deepEqual(listed('nothing', 'settled'), []);
  assert.deepEqual(listed('news', 'ask'), [['all', 't1@2']]);
});

test('news to read, or a fleet the user added, does not make it wait for them; a request does', () => {
  const need = (why, kind, asks) => ({ why, asks, agent: { reply: { kind } } });
  assert.equal(waitsOnUser(need('answer', 'news')), false);
  assert.equal(waitsOnUser(need('added', 'ask')), false);
  assert.equal(waitsOnUser(need('answer', 'ask')), true);
  assert.equal(waitsOnUser(need('question', 'ask')), true);
  assert.equal(waitsOnUser(need('blocked')), true);
  // One that couldn't be sorted may be a request.
  assert.equal(waitsOnUser(need('answer', null)), true);
  // An earlier reply still listed counts as it was, not as the progress after it.
  assert.equal(waitsOnUser(need('answer', 'nothing', true)), true);
  assert.equal(waitsOnUser(need('answer', 'nothing', false)), false);
});

test('an entry kept on the list keeps whether it asked for something', () => {
  const agent = { address: 't1', state: 'working', turn: 1, reply: { text: 'Approve it.', at: 4, kind: 'ask' } };
  const record = { address: 't1', why: 'answer', text: 'Approve it.', question: null, key: 't1@4', turn: 1, at: 4, asks: true };
  const { needs } = keepShown([], [record], [{ id: 'f', priority: 1, agents: [agent] }]);
  assert.equal(needs[0].asks, true);
});

test('after a message sent in focus mode, it stays with that agent until the wait is over, then goes to the highest entry', () => {
  const focus = focusMode();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }), 'a');
  focus.write();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }), 'a');
  assert.equal(focus.show(working('a'), { id: 'b' }), 'a');
  // A fleet above it that comes to need the user doesn't cut the wait short.
  assert.equal(focus.show({ id: 'new' }, working('a'), { id: 'b' }), 'a');
  focus.timeUp();
  assert.equal(focus.show({ id: 'new' }, working('a'), { id: 'b' }), 'new');
});

test('an answer that comes while focus mode waits for it keeps focus there after the wait, until the user deals with it', () => {
  const focus = focusMode();
  focus.show({ id: 'a' }, { id: 'b' });
  focus.write();
  assert.equal(focus.show(working('a'), { id: 'b' }), 'a');
  assert.equal(focus.show({ id: 'a', turn: 2 }, { id: 'b' }), 'a');
  focus.timeUp();
  assert.equal(focus.show({ id: 'a', turn: 2 }, { id: 'b' }), 'a');
});

test('focus mode waits for exactly what "Needs you" lists: a question, a new answer, a prompt or a failure, not progress', () => {
  const ends = (fields) => {
    const fleets = [fleet(1, [judgedLead(2, 'news', fields)])];
    return awaitingAnswer(needsYou(fleets, new Set(), new Set(), hiding), fleets, 't1') === null;
  };
  const reply = (kind, text = 'reply 2') => ({ reply: { text, at: 2, user_at: null, kind } });
  assert.equal(ends(reply('news')), true);
  assert.equal(ends(reply('ask', 'Done.\n\nShip it?')), true);
  assert.equal(ends({ state: 'blocked' }), true);
  assert.equal(ends({ state: 'error' }), true);
  assert.equal(ends(reply('nothing')), false);
  assert.equal(ends(reply('settled')), false);
  assert.equal(ends(reply('checking')), false);
  assert.equal(ends({ state: 'working' }), false);
});

test('moving a fleet that needs the user above the one focus mode waits on for an answer moves focus to it', () => {
  const fleets = (first, second) => [first, second].map((id, i) => fleet(i + 1, [answered(id, 1, 'Answer 1.')], { id }));
  const after = fleets('b', 'a');
  const needs = needsYou(after, new Set(['a@1001']));
  assert.deepEqual(needs.map((n) => n.agent.address), ['b']);
  const place = { ...START, current: 'a', shown: 'a' };
  const awaited = awaitingAnswer(needs, after, 'a');
  assert.equal(focusEntry(needs, place, null, awaited).need.agent.address, 'a');
  assert.equal(focusEntry(needs, afterReorder(place, needs, after, ['a', 'b'], awaited), null, awaited).need.agent.address, 'b');
});

test('focus mode stops waiting for an agent whose fleet closed', () => {
  assert.equal(awaitingAnswer([], [fleet(1, [lead('t1')])], 't2'), null);
  assert.equal(awaitingAnswer([], [fleet(1, [lead('t1')])], null), null);
});

test('the wait for an answer ends on time, but not while the user writes to that agent again or while its answer is still being read', () => {
  const agent = (state, kind) => ({ agent: { state, reply: { kind } } });
  assert.equal(waitEnds({ until: 30, writing: false }, agent('working')), 30);
  assert.equal(waitEnds({ until: 30, writing: false }, agent('done', 'nothing')), 30);
  assert.equal(waitEnds({ until: 30, writing: true }, agent('working')), null);
  assert.equal(waitEnds({ until: 30, writing: false }, agent('done', 'checking')), null);
  // Busy with the message: what was being read is the reply before it.
  assert.equal(waitEnds({ until: 30, writing: false }, agent('working', 'checking')), 30);
});

test('an urgent fleet takes over while focus mode waits for an answer, and focus goes back to that agent while the wait lasts', () => {
  const urgent = () => {
    const focus = focusMode();
    focus.show({ id: 'a' }, { id: 'b' }, working('u', { urgent: true }));
    focus.write();
    assert.equal(focus.show(working('a'), { id: 'b' }, { id: 'u', urgent: true }), 'u');
    assert.equal(focus.interrupted(), 'a');
    return focus;
  };
  assert.equal(urgent().show(working('a'), { id: 'b' }), 'a');
  const late = urgent();
  late.timeUp();
  assert.equal(late.show(working('a'), { id: 'b' }), 'b');
});

test('after a message to an urgent fleet that took over, focus mode waits there too, then goes back to the entry it took over from', () => {
  const focus = focusMode();
  focus.show({ id: 'a' }, { id: 'b' }, working('u', { urgent: true }));
  focus.skip();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, working('u', { urgent: true })), 'b');
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, { id: 'u', urgent: true }), 'u');
  focus.write();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, working('u', { urgent: true })), 'u');
  assert.equal(focus.interrupted(), 'b');
  focus.timeUp();
  assert.equal(focus.show({ id: 'a' }, { id: 'b' }, working('u', { urgent: true })), 'b');
});

test('Got it leaves a quiet fleet available while the board finishes checking its reply', () => {
  const checking = lead('catalog', { unseen: true, reply: { at: 4, kind: 'checking', text: 'The seed order is ready.' } });
  const fleets = [fleet(1, [checking])];
  const dismissed = new Set([questionKey(checking)]);
  const fresh = withNothingRunning(needsYou(fleets, new Set(), new Set(), { hideNeedless: true }), fleets);
  assert.deepEqual(fresh, []);
  const acknowledged = withNothingRunning(needsYou(fleets, dismissed), fleets, new Set(), [], new Set(), dismissed);
  assert.deepEqual(acknowledged.map(({ why }) => why), ['idle']);
});
