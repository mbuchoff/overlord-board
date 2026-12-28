import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ABOUT_RUN, contextTokens, conversation, finishedReply, lastReply, leadUp, mentionedLinks, reachesUser, readTail, transcriptLinks, turnEnded, underWay } from './transcript.mjs';

const entry = (fields) => JSON.stringify(fields);
const said = (text, extra = {}) => entry({ type: 'assistant', isSidechain: false, message: { content: [{ type: 'text', text }] }, ...extra });

test("a Claude agent's latest message is the markdown of the last text it wrote in its session", () => {
  const tail = [
    said('An older answer.'),
    entry({ type: 'user', message: { content: 'next question' } }),
    said('Looking into it.'),
    entry({ type: 'assistant', isSidechain: false, message: { content: [{ type: 'tool_use', name: 'Bash', input: {} }] } }),
    entry({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } }),
    said('**Done.** Here is the table:\n\n| a | b |\n| --- | --- |\n| 1 | 2 |'),
    entry({ type: 'last-prompt' }),
  ].join('\n');
  assert.equal(lastReply(tail), '**Done.** Here is the table:\n\n| a | b |\n| --- | --- |\n| 1 | 2 |');
});

test("a subagent's text in the session is not the agent's latest message", () => {
  assert.equal(lastReply([said('The real answer.'), said('A subagent note.', { isSidechain: true })].join('\n')), 'The real answer.');
});

test('a transcript read from the middle of a line, or with no reply in it, gives no message', () => {
  assert.equal(lastReply('xt": "cut off"}]}}\n' + entry({ type: 'user', message: { content: 'hi' } })), null);
});

const turnEnd = entry({ type: 'system', subtype: 'turn_duration', isSidechain: false });

test("while an agent works on a new message, its finished reply is the last one it gave before that message, with when it gave it", () => {
  const tail = [
    said('Should I build them in that order?', { timestamp: '2026-12-16T15:20:00.000Z' }),
    turnEnd,
    entry({ type: 'user', message: { content: 'Also add a close button' } }),
    said('Adding it now.', { timestamp: '2026-12-16T15:25:00.000Z' }),
  ].join('\n');
  assert.deepEqual(finishedReply(tail), { text: 'Should I build them in that order?', at: Date.parse('2026-12-16T15:20:00.000Z'), quiet: false });
});

test("between turns, an agent's finished reply is its latest one", () => {
  const tail = [said('First.', { timestamp: '2026-12-16T15:00:00.000Z' }), turnEnd, entry({ type: 'user', message: { content: 'go on' } }), said('Second.', { timestamp: '2026-12-16T15:10:00.000Z' }), turnEnd].join('\n');
  assert.equal(finishedReply(tail).text, 'Second.');
});

test('an agent still on its first turn has no finished reply', () => {
  assert.equal(finishedReply([entry({ type: 'user', message: { content: 'start' } }), said('Working on it.')].join('\n')), null);
});

test("an agent's links are every link in its replies, newest first, each with when it last gave it", () => {
  const tail = [
    said('Draft: [reply.md](/w/reply.md)', { timestamp: '2026-12-16T10:00:00.000Z' }),
    said('Notes in [notes.md](/w/notes.md).', { timestamp: '2026-12-16T11:00:00.000Z' }),
    said('A subagent wrote [x.md](/w/x.md)', { isSidechain: true, timestamp: '2026-12-16T11:30:00.000Z' }),
    said('Updated [reply.md](/w/reply.md) again.', { timestamp: '2026-12-16T12:00:00.000Z' }),
  ].join('\n');
  assert.deepEqual(mentionedLinks(tail), [
    { label: 'reply.md', href: '/w/reply.md', at: Date.parse('2026-12-16T12:00:00.000Z') },
    { label: 'notes.md', href: '/w/notes.md', at: Date.parse('2026-12-16T11:00:00.000Z') },
  ]);
});

const ended = (at) => entry({ type: 'system', subtype: 'turn_duration', timestamp: at });
const saidAt = (text, at) => said(text, { timestamp: at });
const asked = (text, at) => entry({ type: 'user', timestamp: at, message: { content: text } });

test('an agent whose last turn ended, with nothing asked of it since, is waiting on the user even while a background shell runs', () => {
  const tail = [asked('Deploy it', '2026-12-16T16:20:00Z'), saidAt('Deployed; watching the run.', '2026-12-16T16:27:00Z'), ended('2026-12-16T16:27:08Z'), entry({ type: 'api-request' })].join('\n');
  assert.deepEqual(turnEnded(tail), { at: Date.parse('2026-12-16T16:27:08Z') });
});

test("an agent is working again once the user answers it, or once a background shell's result comes back to it", () => {
  const before = [saidAt('Shall I go on?', '2026-12-16T16:27:00Z'), ended('2026-12-16T16:27:08Z')];
  assert.equal(turnEnded([...before, asked('yes', '2026-12-16T16:31:36Z')].join('\n')), null);
  assert.equal(turnEnded([...before, asked('<task-notification>done</task-notification>', '2026-12-16T16:31:36Z')].join('\n')), null);
});

test('an agent on its first turn is working', () => {
  assert.equal(turnEnded([asked('Start', '2026-12-16T16:00:00Z'), saidAt('Looking.', '2026-12-16T16:00:05Z')].join('\n')), null);
});

// Notes hc types into the agent that started another, and messages that
// arrived while it was working (recorded as queued commands).
const note = (text) => entry({ type: 'user', message: { content: text } });
const queued = (prompt) => entry({ type: 'attachment', attachment: { type: 'queued_command', prompt } });
const exited = (address) => `<hc>${address} board-probe exited (exit 0). Read: hc read ${address}</hc>`;

test('a reply to nothing but notes that agents exited normally is quiet', () => {
  const tail = [said('Earlier answer.'), turnEnd, note(exited('t1ph')), queued(exited('t1pj')), said('Noted.'), turnEnd].join('\n');
  assert.deepEqual(finishedReply(tail), { text: 'Noted.', at: null, quiet: true });
  assert.equal(finishedReply([note('<hc>t1nv exited (exit 0). Read: hc read t1nv</hc>'), said('Noted.'), turnEnd].join('\n')).quiet, true);
});

const blocked = '<hc>t1nt poster-preview is blocked (permission). See: hc read t1nt</hc>';
const failed = '<hc>t1nt poster-preview exited (exit 1). Read: hc read t1nt</hc>';
const done = '<hc from="t1pf index-recipes">index-recipes: done: report written</hc>';
const replyTo = (reply, ...prompts) => finishedReply([said('Earlier.'), turnEnd, ...prompts, said(reply), turnEnd].join('\n'));

test("a one-line reply to fleets' notes that one is stuck, failed or reported back is quiet, since the fleet says it itself", () => {
  assert.equal(replyTo('t1nt: blocked.', note(blocked)).quiet, true);
  assert.equal(replyTo('Noted.', note(failed)).quiet, true);
  assert.equal(replyTo('t1pf: done.', note(done), queued(blocked)).quiet, true);
});

test('a reply to fleets\' notes that adds more than a line is not quiet', () => {
  assert.equal(replyTo('t1nt is stuck on the same prompt as t1pq.\n\nShould I add a row to the seed list?', note(blocked)).quiet, false);
  assert.equal(replyTo(`t1pf: done. ${'It found more than the fleet said, and here is why that matters. '.repeat(4)}`, note(done)).quiet, false);
});

test("a reply is not quiet when its turn also held the user's message, however short", () => {
  assert.equal(replyTo('Closed.', note(exited('t1ph')), queued('[Overlord Board] close the fleet')).quiet, false);
  assert.equal(replyTo('Yes.', note('[Overlord Board] what is #2?')).quiet, false);
});

// A subagent's report or another session's message: Claude Code marks it as not typed.
const peer = (text) => entry({ type: 'user', isMeta: true, message: { content: text } });

test("the overlord's finished reply holds every reply it finished since the user's last message, oldest first, with when it gave the last", () => {
  const tail = [
    note('[Overlord Board] what is #2?'),
    said('An older answer.'),
    turnEnd,
    note('\n\n<pasted_content id="1">\n[Overlord Board] rename my fleets\n</pasted_content id="1">'),
    said('Renaming is on the board.'),
    turnEnd,
    peer('<agent-message from="a1">the planting guide says to group seeds by month</agent-message>'),
    said('Should I add a column for planting month?'),
    turnEnd,
    note('<hc>t1pq release is blocked (question). See: hc read t1pq</hc>'),
    queued('<task-notification>\n<task-id>a1</task-id>\n</task-notification>'),
    said('The label is missing a month. Should I add it?', { timestamp: '2026-12-17T16:00:00.000Z' }),
    turnEnd,
  ].join('\n');
  assert.deepEqual(finishedReply(tail, { sinceUser: true }), {
    text: 'Renaming is on the board.\n\n---\n\nShould I add a column for planting month?\n\n---\n\nThe label is missing a month. Should I add it?',
    at: Date.parse('2026-12-17T16:00:00.000Z'),
    quiet: false,
    parts: [
      { text: 'Renaming is on the board.', at: null },
      { text: 'Should I add a column for planting month?', at: null },
      { text: 'The label is missing a month. Should I add it?', at: Date.parse('2026-12-17T16:00:00.000Z') },
    ],
  });
  // Any other agent's finished reply is still only its last.
  assert.equal(finishedReply(tail).text, 'The label is missing a month. Should I add it?');
});

test("what led up to an agent's last reply is its replies before it back to the user's last message, and when it answered that", () => {
  const at = '2026-12-17T15:00:00.000Z';
  const helper = note('<hc from="t2 tester">tester: done</hc>');
  const tail = [note('an old request'), said('Old answer.'), turnEnd, note('ship it'), said('Shipping.', { timestamp: at }), turnEnd, helper, said('Approve the deploy in t3.'), turnEnd, helper, said('Deployed.'), turnEnd].join('\n');
  assert.deepEqual(leadUp(tail), { earlier: ['Old answer.', 'Shipping.', 'Approve the deploy in t3.'], user: 'ship it', user_at: Date.parse(at) });
  assert.deepEqual(leadUp([helper, said('Noted.'), turnEnd].join('\n')), { earlier: [], user: '', user_at: null });
  // Pasted text can be another agent's note.
  assert.equal(leadUp([note('go'), said('Going.'), turnEnd, note('<pasted_content id="1"><hc from="t2 x">hi</hc></pasted_content id="1">'), said('Noted.'), turnEnd].join('\n')).user, 'go');
});

test("the overlord's replies to nothing but notes that agents exited normally are left out of what it said since the user's last message", () => {
  const tail = [note('[Overlord Board] close it'), said('Closed.'), turnEnd, note(exited('t1py')), said('Noted.'), turnEnd].join('\n');
  assert.deepEqual(finishedReply(tail, { sinceUser: true }), { text: 'Closed.', at: null, quiet: true });
  // When that's all it has said, that reply still shows.
  assert.equal(finishedReply([note(exited('t1py')), said('Noted.'), turnEnd].join('\n'), { sinceUser: true }).text, 'Noted.');
});

test("whether the end of the overlord's transcript reaches back to the user's last message, or to as many replies as it shows", () => {
  assert.equal(reachesUser([note('[Overlord Board] rename it'), said('Renamed.'), turnEnd, note(exited('t1py')), said('Noted.'), turnEnd].join('\n')), true);
  assert.equal(reachesUser(['xt": "cut off"}]}}', said('Renamed.'), turnEnd, note(exited('t1py')), said('Noted.'), turnEnd].join('\n')), false);
  const many = Array.from({ length: 12 }, (_, i) => [note(`<hc>t${i} x is blocked (permission). See: hc read t${i}</hc>`), said(`Reply ${i}.`), turnEnd].join('\n'));
  assert.equal(reachesUser(['xt": "cut off"}]}}', ...many].join('\n')), true);
});

const at = (minute) => `2026-12-17T16:${String(minute).padStart(2, '0')}:00.000Z`;
const ms = (minute) => Date.parse(at(minute));
const historyTail = [
  'xt": "cut off"}]}}',
  entry({ type: 'user', uuid: 'u1', timestamp: at(1), message: { content: '[Overlord Board] rename my fleets' } }),
  said('Looking.', { uuid: 'a1', timestamp: at(2) }),
  said('Renamed.', { uuid: 'a2', timestamp: at(3) }),
  turnEnd,
  entry({ type: 'user', uuid: 'n1', timestamp: at(4), message: { content: '<hc from="t1px review-recipes">review-recipes: done: 12 recipes reviewed</hc>' } }),
  entry({ type: 'attachment', uuid: 't1', timestamp: at(5), attachment: { type: 'queued_command', prompt: '<task-notification>\n<task-id>b1</task-id>\n</task-notification>' } }),
  entry({ type: 'user', uuid: 'u2', timestamp: at(6), message: { content: '\n\n<pasted_content id="1">\n[Overlord Board] add a pencil\n</pasted_content id="1">' } }),
  entry({ type: 'user', uuid: 'p1', isMeta: true, timestamp: at(7), message: { content: '<agent-message from="a1">report</agent-message>' } }),
  entry({ type: 'user', uuid: 'c1', timestamp: at(8), message: { content: '<command-name>/effort</command-name>\n<command-message>effort</command-message>\n<command-args>max</command-args>' } }),
  said('Added.', { uuid: 'a3', timestamp: at(9) }),
  said('A subagent note.', { uuid: 's1', isSidechain: true, timestamp: at(9) }),
  turnEnd,
].join('\n');

test("an agent's conversation lists the user's messages, every reply it wrote (marking each turn's last) and notes from other agents, oldest first", () => {
  assert.deepEqual(conversation(historyTail).messages, [
    { id: 'u1', who: 'you', text: 'rename my fleets', at: ms(1) },
    { id: 'a1', who: 'agent', text: 'Looking.', at: ms(2), final: false },
    { id: 'a2', who: 'agent', text: 'Renamed.', at: ms(3), final: true },
    { id: 'n1', who: 'note', text: 't1px review-recipes: review-recipes: done: 12 recipes reviewed', at: ms(4) },
    { id: 'u2', who: 'you', text: 'add a pencil', at: ms(6) },
    { id: 'c1', who: 'you', text: '/effort max', at: ms(8) },
    { id: 'a3', who: 'agent', text: 'Added.', at: ms(9), final: true },
  ]);
});

test('an earlier page of the conversation holds the messages just before the oldest one shown, and says whether there are more', () => {
  assert.deepEqual(conversation(historyTail, { before: ms(6), limit: 2 }), {
    messages: [
      { id: 'a2', who: 'agent', text: 'Renamed.', at: ms(3), final: true },
      { id: 'n1', who: 'note', text: 't1px review-recipes: review-recipes: done: 12 recipes reviewed', at: ms(4) },
    ],
    more: true,
  });
  assert.equal(conversation(historyTail, { before: ms(3), limit: 5 }).more, false);
});

test('a scheduled run shows in the conversation as a note with its message, without what the board told the agent about it, also when it arrived as pasted text', () => {
  const run = `[Scheduled run: Daily brief]\n\nWrite my brief.\n\n${ABOUT_RUN}\nReport how it went.`;
  for (const content of [run, `\n\n<pasted_content id="4bec">\n${run}\n</pasted_content id="4bec">`]) {
    const [message] = conversation(entry({ type: 'user', message: { content } })).messages;
    assert.deepEqual([message.who, message.text], ['note', 'Scheduled run: Daily brief\n\nWrite my brief.']);
  }
  const [typed] = conversation(entry({ type: 'user', message: { content: '[Scheduled run: x]\nwhat does this mean?' } })).messages;
  assert.equal(typed.who, 'you');
});

test("how full a chat is comes from its last answer's token counts, and is nothing right after a summary", () => {
  const answered = entry({ type: 'assistant', message: { content: [], usage: { input_tokens: 5, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 1_000 } } });
  assert.equal(contextTokens(`${answered}\n${entry({ type: 'user', message: { content: 'thanks' } })}`), 91_005);
  assert.equal(contextTokens(`${answered}\n${entry({ type: 'user', isCompactSummary: true, message: { content: 'Summary' } })}`), 0);
  assert.equal(contextTokens(''), 0);
});

test('the links in a whole transcript include ones further back than the end the board reads, and only the agent\'s own replies count', async () => {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'board-transcript-')), 'session.jsonl');
  const filler = said('x'.repeat(64 * 1024));
  await writeFile(file, [
    said('Notes: [notes](/w/notes.md)', { timestamp: '2026-12-20T16:55:00.000Z' }),
    entry({ type: 'user', message: { content: [{ type: 'tool_result', content: '[read it](/w/from-a-tool.md)' }] } }),
    entry({ type: 'user', message: { content: 'see [mine](/w/from-the-user.md)' } }),
    said('[subagent](/w/subagent.md)', { isSidechain: true }),
    ...Array(40).fill(filler),
    said('Again: [notes](/w/notes.md) and [plan](/w/plan.md)', { timestamp: '2026-12-21T12:43:00.000Z' }),
    ...Array(40).fill(filler),
    said('Done: [report](/w/report.md)', { timestamp: '2026-12-21T14:19:00.000Z' }),
  ].join('\n') + '\n');
  // The end the board reads has only the newest of them.
  assert.deepEqual(mentionedLinks(await readTail(file)).map((l) => l.href), ['/w/report.md']);
  assert.deepEqual(await transcriptLinks(file), [
    { label: 'report', href: '/w/report.md', at: Date.parse('2026-12-21T14:19:00.000Z') },
    { label: 'notes', href: '/w/notes.md', at: Date.parse('2026-12-21T12:43:00.000Z') },
    { label: 'plan', href: '/w/plan.md', at: Date.parse('2026-12-21T12:43:00.000Z') },
  ]);
});

test('underWay gives what was asked since the last turn ended, and what the agent wrote since', () => {
  const line = (entry) => JSON.stringify(entry);
  const said = (text) => line({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  const asked = (content) => line({ type: 'user', message: { content } });
  const ended = line({ type: 'system', subtype: 'turn_duration' });
  const tail = [asked('old'), said('old answer'), ended, asked('Fix the header'), said('Looking'), said('Found it')].join('\n');
  assert.deepEqual(underWay(tail), { asked: 'Fix the header', said: 'Found it' });
  assert.deepEqual(underWay([asked('old'), said('old answer'), ended].join('\n')), { asked: '', said: '' });
});
