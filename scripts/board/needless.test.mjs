import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { judgeable, judgePrompt, kindFrom, needlessJudge, replyId, saveHidden, unreadReplies } from './needless.mjs';

const list = (fields) => JSON.stringify({ asks: [], kind: 'update', notice: '', settles: false, ...fields });
const reason = (fields) => JSON.stringify({ do_now: '', same_as: 0, result: '', stuck: '', ...fields });
const kind = (listed = {}, reasons = {}, text = 'The tester has started.', overlord = false) => kindFrom(text, list(listed), reason(reasons), overlord);

test('an answer is progress only when both readings find nothing for the user', () => {
  assert.equal(kind(), 'nothing');
  assert.equal(kind({ settles: true }), 'settled');
  assert.equal(kind({ asks: [{ quote: 'run this', when: 'now' }] }), 'ask');
  assert.equal(kind({}, { do_now: 'approve the deploy' }), 'ask');
  assert.equal(kind({}, { stuck: "can't go on" }), 'ask');
  assert.equal(kind({ kind: 'answer' }), 'news');
  assert.equal(kind({}, { result: 'It is merged' }), 'news');
  assert.equal(kind({ notice: 'I told you too early' }), 'news');
});

test('something to do later or only if the user likes is no request', () => {
  assert.equal(kind({ asks: [{ quote: 'tell me when it ends', when: 'later' }, { quote: 'say so if you want it', when: 'optional' }] }), 'nothing');
});

test('request words show an answer both readings missed, except in what the overlord passes on', () => {
  for (const text of ['I still need two things from you.', '**Waiting on you:** the pane.', 'One decision is left for you.', "I'm still waiting for your answer.", 'Want me to update it?']) assert.equal(kind({}, {}, text), 'ask', text);
  for (const text of ['Nothing is waiting on you.', 'Nothing needs you now.', "I'm waiting for the build."]) assert.equal(kind({}, {}, text), 'nothing', text);
  assert.equal(kind({}, {}, 't3 is waiting for you to merge.', true), 'nothing');
});

test("an answer that isn't both forms gives no kind", () => {
  assert.equal(kindFrom('x', 'update', reason()), null);
  assert.equal(kindFrom('x', list(), '{}'), null);
  assert.equal(kindFrom('x', '{"asks": [], "kind": "maybe"}', reason()), null);
});

test('only a new answer is judged, and never a scheduled job\'s', () => {
  const agent = { address: 't1', state: 'done', unseen: true, reply: { text: 'Started.', at: 1 } };
  assert.equal(judgeable({}, agent), true);
  assert.equal(judgeable({ overlord: true }, agent), true);
  assert.equal(judgeable({ jobs: [{}] }, agent), false);
  assert.equal(judgeable({ snooze: {} }, agent), false);
  assert.equal(judgeable({}, { ...agent, unseen: false }), false);
  assert.equal(judgeable({}, { ...agent, state: 'working' }), false);
  assert.equal(replyId(agent), 't1@1');
});

test("the model reads the earlier replies, the user's message, then the new one, a long one without its middle", () => {
  const prompt = judgePrompt({ text: `start ${'x'.repeat(20_000)} end`, user: 'go ahead', earlier: ['Approve it?'] });
  assert.ok(prompt.indexOf('Approve it?') < prompt.indexOf('go ahead') && prompt.indexOf('go ahead') < prompt.indexOf('start '));
  assert.ok(prompt.length < 11_000 && prompt.includes(' end'));
});

test('a reply that needed the user is kept after progress until they have read it', () => {
  const unread = unreadReplies();
  const agent = (at, unseen = true) => ({ address: 't1', unseen, reply: { text: `reply ${at}`, at } });
  unread.note(agent(1), 'ask');
  assert.equal(unread.pending(agent(1)), null);
  unread.note(agent(2), 'nothing');
  assert.deepEqual(unread.pending(agent(2)), { text: 'reply 1', at: 1, asks: true });
  unread.note(agent(2, false), 'nothing');
  assert.equal(unread.pending(agent(3)), null);
});

test('hidden replies are logged one JSON line each', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hidden-'));
  const file = path.join(dir, 'a', 'hidden.jsonl');
  await saveHidden(file, 't1@5', 'nothing', { text: 'Started.', fleet: 'one' }, 0);
  await saveHidden(file, 't1@6', 'settled', { text: 'Recorded.', fleet: 'one' }, 0);
  const lines = (await readFile(file, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((l) => [l.id, l.fleet, l.kind, l.text]), [['t1@5', 'one', 'nothing', 'Started.'], ['t1@6', 'one', 'settled', 'Recorded.']]);
  await rm(dir, { recursive: true });
});

test('each reply is judged once, a few at a time, and one the model fails on gets no kind', async () => {
  let open = 0;
  let most = 0;
  let calls = 0;
  let done;
  const all = new Promise((resolve) => { done = resolve; });
  let changes = 0;
  const judge = needlessJudge({
    retryMs: 60_000,
    ask: async ({ text }) => {
      calls += 1;
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      open -= 1;
      if (text === 'fails') throw new Error('no model');
      return 'nothing';
    },
    onChange: () => { if (++changes === 6) done(); },
  });
  for (let i = 0; i < 5; i++) judge.want(`t${i}`, { text: 'text' });
  judge.want('bad', { text: 'fails' });
  judge.want('t0', { text: 'text' });
  assert.equal(judge.of('t0'), 'checking');
  await all;
  assert.deepEqual([calls, most, judge.of('t0'), judge.of('bad'), judge.of('never')], [6, 3, 'nothing', null, undefined]);
});

test('a reply the model could not be asked about shows, and is tried again', async () => {
  let calls = 0;
  const kinds = [];
  await new Promise((resolve) => {
    // Keeps the test running: the judge's own timer doesn't.
    const alive = setTimeout(() => {}, 5000);
    const judge = needlessJudge({
      retryMs: 1,
      ask: async () => {
        if (++calls < 3) throw new Error('spawn claude ENOENT');
        return 'nothing';
      },
      onChange: () => {
        kinds.push(judge.of('t1'));
        if (kinds.length === 3) { clearTimeout(alive); resolve(); }
      },
    });
    judge.want('t1', { text: 'text' });
  });
  assert.deepEqual(kinds, [null, null, 'nothing']);
});

test('saying that nothing is needed is not a request, but a request beside it still is', () => {
  const none = ['Nothing in the garden plan needs you now.', "The garden plan doesn't need you now, and you can step away.", 'Nothing needs your attention.', 'It does not need your approval.'];
  for (const text of none) assert.equal(kind({}, {}, text), 'nothing', text);
  const asks = ['Nothing else is running. The merge needs your approval.', 'Nothing in the app needs you now, but the merge needs your approval.', "It doesn't need you now. I still need the date.", 'The merge needs you now.'];
  for (const text of asks) assert.equal(kind({}, {}, text), 'ask', text);
});

test("the model is told when an earlier reply already answered the user's message", () => {
  assert.match(judgePrompt({ text: 'Round 3 started.', user: "You don't need me?", answered: true }), /<user_message already_answered="yes">/);
  assert.doesNotMatch(judgePrompt({ text: 'No.', user: "You don't need me?" }), /already_answered/);
});
