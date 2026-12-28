import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexConversation, codexLinks, codexReplies, heldSessionFile, pickCodexSession } from './codex.mjs';

const line = (fields) => JSON.stringify(fields);
const at = (minute) => `2026-12-17T18:${String(minute).padStart(2, '0')}:00.000Z`;
const ms = (minute) => Date.parse(at(minute));
const message = (role, text, minute, phase) => line({ timestamp: at(minute), type: 'response_item', payload: { type: 'message', role, ...(phase ? { phase } : {}), content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }] } });
const turnEnd = (minute) => line({ timestamp: at(minute), type: 'event_msg', payload: { type: 'task_complete' } });

const tail = [
  'ut_text","text":"cut off"}]}}',
  line({ timestamp: at(0), type: 'session_meta', payload: { id: 's1', cwd: '/Users/example/repos/garden-24-seed-catalog' } }),
  message('developer', '<skills_instructions> ## Skills', 0),
  message('user', '<environment_context>\n  <cwd>/Users/example/repos/garden-24-seed-catalog</cwd>\n</environment_context>', 0),
  message('user', '# AGENTS.md instructions for /Users/example/repos\n\n<INSTRUCTIONS>...', 0),
  message('user', 'Sort these seeds.\n\npeas, beans', 1),
  message('assistant', "I'll sort by planting month.", 2, 'commentary'),
  line({ timestamp: at(2), type: 'response_item', payload: { type: 'reasoning', summary: [] } }),
  message('assistant', 'Peas go first.', 3, 'final_answer'),
  turnEnd(3),
  message('user', '{ "seeds": ["basil"] }', 4),
  message('assistant', 'Basil goes on the windowsill.', 5),
  turnEnd(5),
].join('\n');

test("a Codex agent's conversation lists the user's messages and its replies, marking final answers, and leaves out Codex's own instructions and context", () => {
  assert.deepEqual(codexConversation(tail).messages, [
    { id: `you@${ms(1)}`, who: 'you', text: 'Sort these seeds.\n\npeas, beans', at: ms(1) },
    { id: `agent@${ms(2)}`, who: 'agent', text: "I'll sort by planting month.", at: ms(2), final: false },
    { id: `agent@${ms(3)}`, who: 'agent', text: 'Peas go first.', at: ms(3), final: true },
    { id: `you@${ms(4)}`, who: 'you', text: '{ "seeds": ["basil"] }', at: ms(4) },
    { id: `agent@${ms(5)}`, who: 'agent', text: 'Basil goes on the windowsill.', at: ms(5), final: true },
  ]);
});

test('an earlier page of a Codex conversation holds the messages just before the oldest one shown, and says whether there are more', () => {
  assert.deepEqual(codexConversation(tail, { before: ms(4), limit: 1 }).messages.map((m) => m.text), ['Peas go first.']);
  assert.equal(codexConversation(tail, { before: ms(4), limit: 1 }).more, true);
});

const sessions = [
  { file: 'a.jsonl', id: 'aa000001', cwd: '/Users/example/repos/garden-24-seed-catalog', at: Date.parse('2026-12-15T19:57:26Z') },
  { file: 'b.jsonl', id: 'aa000002', cwd: '/Users/example/repos/garden-24-seed-catalog', at: Date.parse('2026-12-15T21:48:50Z') },
  { file: 'c.jsonl', id: 'aa000003', cwd: '/Users/example/repos/other', at: Date.parse('2026-12-15T21:48:49Z') },
];

test('a Codex process writes to the session started in its folder just after the process started', () => {
  assert.equal(pickCodexSession(sessions, { cwd: '/Users/example/repos/garden-24-seed-catalog', startedAt: Date.parse('2026-12-15T21:48:47Z') }), 'b.jsonl');
});

test('a Codex process started with resume writes to the session it names, and one with no matching session has none', () => {
  assert.equal(pickCodexSession(sessions, { cwd: '/x', startedAt: Date.parse('2026-12-17T10:00:00Z'), argv: ['codex', 'resume', 'aa000001'] }), 'a.jsonl');
  assert.equal(pickCodexSession(sessions, { cwd: '/Users/example/repos/garden-24-seed-catalog', startedAt: Date.parse('2026-12-17T10:00:00Z') }), null);
});

test('two Codex agents whose sessions started in the same folder within a minute of each other get no conversation, rather than possibly the other one\'s', () => {
  const twins = [
    { file: 'impl.jsonl', id: 'aa000004-0001', cwd: '/Users/example/repos/kite-plans', at: Date.parse('2030-04-09T14:30:00.000Z') },
    { file: 'e2e.jsonl', id: 'aa000005-0002', cwd: '/Users/example/repos/kite-plans', at: Date.parse('2030-04-09T14:30:05.000Z') },
  ];
  assert.equal(pickCodexSession(twins, { cwd: '/Users/example/repos/kite-plans', startedAt: Date.parse('2026-12-17T18:59:56Z') }), null);
});

test('the session file a Codex process holds open is the one it writes to', () => {
  const lsof = [
    'p12000',
    'fcwd',
    'n/Users/example/repos/kite-plans',
    'f12',
    'n/Users/example/.codex/logs_2.sqlite',
    'f31',
    'n/Users/example/.codex/sessions/2030/04/09/rollout-2030-04-09T14-30-00-aa000004-0001.jsonl',
  ].join('\n');
  assert.equal(heldSessionFile(lsof), '/Users/example/.codex/sessions/2030/04/09/rollout-2030-04-09T14-30-00-aa000004-0001.jsonl');
  assert.equal(heldSessionFile('p13000\nfcwd\nn/Users/example/repos/garden-24-seed-catalog'), null);
});

test("a Codex agent's latest message is its newest reply, and its last answer is the one it ended its last turn with, which stays while it works on the next", () => {
  assert.deepEqual(codexReplies(tail), { latest: 'Basil goes on the windowsill.', finished: { text: 'Basil goes on the windowsill.', at: ms(5) } });
  const working = [tail, message('user', 'Now list the herbs.', 6), message('assistant', "I'll list the herbs.", 7, 'commentary')].join('\n');
  assert.deepEqual(codexReplies(working), { latest: "I'll list the herbs.", finished: { text: 'Basil goes on the windowsill.', at: ms(5) } });
});

test("the links in a whole Codex session are the ones in its answers, newest first, once each, as the board reads them from its latest answer", () => {
  const session = [
    message('user', 'Write it up', 1),
    message('assistant', 'Drafting [scratch](/w/scratch.md) first.', 2, 'commentary'),
    message('assistant', 'It is in [notes](/w/notes.md).', 3, 'final_answer'),
    turnEnd(3),
    message('user', 'And the plan? [mine](/w/mine.md)', 4),
    message('assistant', 'See [plan](/w/plan.md) and [notes](/w/notes.md).', 5),
    turnEnd(5),
  ].join('\n');
  assert.deepEqual(codexLinks(session), [
    { label: 'plan', href: '/w/plan.md', at: ms(5) },
    { label: 'notes', href: '/w/notes.md', at: ms(5) },
  ]);
});
