import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { claudeArgs, claudeSettings, codexArgs, codexSession, listSuspended, openElsewhere, removeSuspended, resumable, saveSuspended, yoloArgs } from './suspend.mjs';

const line = (fields) => JSON.stringify(fields);

test("a Claude agent resumes on its own conversation with the permission mode, effort and model it last used", () => {
  const tail = [
    line({ type: 'user', permissionMode: 'default', message: { content: 'start' } }),
    line({ type: 'assistant', effort: 'high', requestedModel: 'claude-opus-5-5', message: { content: [] } }),
    line({ type: 'user', permissionMode: 'auto', message: { content: 'go on' } }),
    line({ type: 'user', permissionMode: null, message: { content: [{ type: 'tool_result' }] } }),
    line({ type: 'assistant', effort: 'xhigh', requestedModel: 'claude-opus-5-5', message: { content: [] } }),
  ].join('\n');
  const settings = claudeSettings(tail);
  assert.deepEqual(settings, { permissionMode: 'auto', effort: 'xhigh', model: 'claude-opus-5-5' });
  assert.deepEqual(claudeArgs('00000000-0000-4000-8000-000000000001', settings),
    ['claude', '--resume', '00000000-0000-4000-8000-000000000001', '--permission-mode', 'auto', '--effort', 'xhigh', '--model', 'claude-opus-5-5']);
});

test('a Claude agent that ran with permission checks skipped resumes that way, and one with no recorded settings resumes with the defaults', () => {
  assert.deepEqual(claudeArgs('s1', { permissionMode: 'bypassPermissions', effort: null, model: null }), ['claude', '--resume', 's1', '--dangerously-skip-permissions']);
  assert.deepEqual(claudeArgs('s1', claudeSettings('')), ['claude', '--resume', 's1']);
});

test('a Codex agent resumes its session with the options it was started with, but not its first prompt', () => {
  const argv = ['/Users/me/.nvm/bin/codex', '--no-daemon', '--dangerously-bypass-approvals-and-sandbox', '-c', 'tui.terminal_title=[]', '-m', 'gpt-6.2', 'Explain the seed chart'];
  assert.deepEqual(codexArgs(argv, '00000000-0000-4000-8000-000000000002'),
    ['codex', 'resume', '00000000-0000-4000-8000-000000000002', '--no-daemon', '--dangerously-bypass-approvals-and-sandbox', '-c', 'tui.terminal_title=[]', '-m', 'gpt-6.2']);
  assert.deepEqual(codexArgs(['codex', 'resume', 'old-id', '--search'], 'new-id'), ['codex', 'resume', 'new-id', '--search']);
});

test("a Codex agent's session is the latest one in its folder that began after the agent started", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'codex-home-'));
  const day = path.join(home, 'sessions', '2026', '12', '15');
  await mkdir(day, { recursive: true });
  const rollout = async (id, cwd, iso, mtimeSec) => {
    const file = path.join(day, `rollout-${id}.jsonl`);
    await writeFile(file, line({ type: 'session_meta', payload: { id, cwd, timestamp: iso } }) + '\n');
    await utimes(file, mtimeSec, mtimeSec);
  };
  const started = Date.parse('2026-12-15T21:48:47Z');
  await rollout('before', '/w/garden-24', '2026-12-15T19:57:26Z', 1000);
  await rollout('other-folder', '/w/elsewhere', '2026-12-15T21:48:50Z', 3000);
  await rollout('this-one', '/w/garden-24', '2026-12-15T21:48:50Z', 2000);
  assert.equal(await codexSession(home, '/w/garden-24', started), 'this-one');
  assert.equal(await codexSession(home, '/w/nowhere', started), null);
});

test('a suspended fleet is kept under its old name and priority until it resumes, and a snoozed name loses its snooze', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'suspended-'));
  const leads = [{ address: 't1cz', app: 'claude-code', cwd: '/w/garden-18', name: null, session: 's1', argv: ['claude', '--resume', 's1'] }];
  const saved = await saveSuspended(dir, { id: 'tbabc', name: '...12/17 9am, garden-18 - watering schedule', priority: 4, wake: null, leads }, 1000);
  assert.equal(saved.name, 'garden-18 - watering schedule');
  assert.deepEqual((await listSuspended(dir)).map((f) => [f.id, f.name, f.priority, f.suspended_at, f.leads.length]), [['tbabc', 'garden-18 - watering schedule', 4, 1000, 1]]);
  await removeSuspended(dir, 'tbabc');
  assert.deepEqual(await listSuspended(dir), []);
});

test("resuming is refused while a Claude lead's conversation is open in a running agent, but not for one whose agent has exited", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'claude-home-'));
  await mkdir(path.join(home, 'sessions'));
  await writeFile(path.join(home, 'sessions', `${process.pid}.json`), line({ pid: process.pid, sessionId: 'open-one' }));
  await writeFile(path.join(home, 'sessions', '999999.json'), line({ pid: 999999, sessionId: 'exited-one' }));
  const fleet = (session) => ({ leads: [{ address: 't9', app: 'claude-code', session }] });
  assert.deepEqual(await openElsewhere(home, fleet('open-one')), [{ address: 't9', pid: process.pid }]);
  assert.deepEqual(await openElsewhere(home, fleet('exited-one')), []);
});

test('an agent the overlord reopens runs without permission prompts, whatever mode it ran in before', () => {
  assert.deepEqual(yoloArgs(['claude', '--resume', 's1', '--permission-mode', 'auto', '--effort', 'xhigh']),
    ['claude', '--resume', 's1', '--dangerously-skip-permissions', '--effort', 'xhigh']);
  assert.deepEqual(yoloArgs(['claude', '--resume', 's1', '--dangerously-skip-permissions']), ['claude', '--resume', 's1', '--dangerously-skip-permissions']);
  assert.deepEqual(yoloArgs(['codex', 'resume', 'c1', '--no-daemon', '-a', 'on-request', '-s', 'workspace-write', '-m', 'gpt-6.2']),
    ['codex', 'resume', 'c1', '--dangerously-bypass-approvals-and-sandbox', '--no-daemon', '-m', 'gpt-6.2']);
});

test('A suspended fleet’s leads appear unread if it wakes on schedule and keep their prior read state if it is resumed manually', async () => {
  const record = {
    wake: 2_000,
    leads: ['00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000020'].map((session) => ({ app: 'codex', unseen: false, session, argv: ['codex', 'resume', session] })),
  };
  const due = await resumable(record, { waking: true, now: 2_000 });
  assert.deepEqual(due.leads.map((lead) => lead.unseen), [true, true]);
  assert.ok(due.wake_id);
  const manual = await resumable(record);
  assert.deepEqual(manual.leads.map((lead) => lead.unseen), [false, false]);
  assert.equal(manual.wake_id, undefined);
  await assert.rejects(resumable(record, { waking: true, now: 1_000 }), /not due/i);
});
