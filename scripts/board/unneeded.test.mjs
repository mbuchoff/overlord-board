import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { saveUnneeded, unneededRecord } from './unneeded.mjs';

const board = {
  fleets: [
    { id: 'tb1', name: 'kitchen-timer', agents: [{ address: 't1pw', turn: 83 }] },
    { id: 'tb2', name: 'old-name', snooze: { name: 'snoozed-name' }, agents: [{ address: 't9', turn: 4 }] },
    { id: 'tb0', name: null, overlord: true, agents: [{ address: 't1hd', turn: 273 }] },
  ],
};
const MARKED = Date.parse('2026-12-21T15:00:00Z');
const REPLIED = Date.parse('2026-12-21T14:58:00Z');

test('a marked reply keeps the agent, its fleet, why it was listed, when it came and what it said', () => {
  const record = unneededRecord({ address: 't1pw', why: 'answer', text: 'The labels are printing. No need to check them yet.', at: REPLIED, turn: 80 }, board, MARKED);
  assert.deepEqual(record, {
    marked_at: '2026-12-21T15:00:00.000Z',
    address: 't1pw',
    fleet: 'kitchen-timer',
    overlord: false,
    why: 'answer',
    reply_at: '2026-12-21T14:58:00.000Z',
    turn: 80,
    text: 'The labels are printing. No need to check them yet.',
  });
});

test("a mark names a snoozed fleet as the board does, says it's the overlord's, and falls back to the agent's turn", () => {
  assert.equal(unneededRecord({ address: 't9', why: 'question', text: 'Is 3:25 fine?' }, board, MARKED).fleet, 'snoozed-name');
  const overlord = unneededRecord({ address: 't1hd', why: 'answer', text: 't203 is waiting in its tab.' }, board, MARKED);
  assert.equal(overlord.overlord, true);
  assert.equal(overlord.turn, 273);
  assert.equal(overlord.reply_at, null);
});

test('only a reply from an agent on the board can be marked', () => {
  assert.throws(() => unneededRecord({ address: 't404', why: 'answer', text: 'x' }, board), /No agent t404/);
  assert.throws(() => unneededRecord({ address: 't1pw', why: 'blocked', text: 'x' }, board), /Only a reply/);
  assert.throws(() => unneededRecord({ address: 't1pw', why: 'added', text: 'x' }, board), /Only a reply/);
  assert.throws(() => unneededRecord({ address: 't1pw', why: 'answer', text: '  ' }, board), /needs the reply/);
});

test('a very long reply is cut to the first 100,000 characters', () => {
  const record = unneededRecord({ address: 't1pw', why: 'answer', text: 'a'.repeat(100_050) }, board, MARKED);
  assert.equal(record.text.length, 100_000);
});

test('marks are appended one JSON line each, readable only by this user', async () => {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'unneeded-')), 'nested', 'unneeded.jsonl');
  await saveUnneeded(file, { address: 't1pw', text: 'one' });
  await saveUnneeded(file, { address: 't1pt', text: 'two\nlines' });
  const lines = (await readFile(file, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((l) => l.text), ['one', 'two\nlines']);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});
