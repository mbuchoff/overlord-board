import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CHANGES, branchedLead, deleteJob, describeRepeat, launchRecord, listJobs, markJobs, newChat, newJob, nextRun, reportOn, runMessage, saveJob, updateJob } from './jobs.mjs';
import { listClosed } from './closed.mjs';

// Sunday, December 20, 2026, 10:30 AM on this Mac.
const now = new Date(2026, 11, 20, 10, 30).getTime();
const day = (d, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
const folder = () => mkdtemp(path.join(os.tmpdir(), 'jobs-'));
const lead = { address: 't7', app: 'claude-code', name: 'plan-spring-planting', cwd: '/r/gardening/spring-planting', session: 's-plan', unseen: true, argv: ['claude', '--resume', 's-plan', '--permission-mode', 'plan', '--effort', 'high', '--model', 'opus'] };
const body = (more = {}) => ({ name: 'Daily brief', message: 'What did I do yesterday?', repeat: 'weekdays at 09:00', tell: 'always', ...more });
const daily = (more) => newJob(body(more), { how: 'new', app: 'claude-code', cwd: '/r/adhoc/brief', name: 'daily-brief' }, { now });
const watch = (how = 'branch', more = {}) => newJob(body({ name: 'Watch spring planting', repeat: 'daily every 2h', tell: 'changes', ...more }), { how, lead, from: 'plan - spring planting', name: 'watch-spring-planting', open: { address: 't7', tab: 'tb7' } }, { now });

test('a job on weekdays at set times runs at the next of them, skipping the weekend', () => {
  assert.equal(nextRun('weekdays at 09:00', now), day(21, 9));
  assert.equal(nextRun('weekdays at 9am,2:30pm', day(21, 9)), day(21, 14, 30));
  assert.equal(nextRun('weekdays at 9am,2:30pm', day(25, 15)), day(28, 9));
  assert.equal(nextRun('mon, thu at 17:00', day(21, 17)), day(24, 17));
});

test('a job that repeats through the day runs on the clock from the start of its hours, and not outside them', () => {
  assert.equal(nextRun('daily every 2h', now), day(20, 12));
  assert.equal(nextRun('every 30m', now), day(20, 11));
  assert.equal(nextRun('daily every 2h 08:00-18:00', day(20, 18)), day(21, 8));
  assert.equal(nextRun('daily every 45m 9am-10am', day(20, 9)), day(20, 9, 45));
});

test('a job every other week runs on its first day and every 14 days after, across a clock change', () => {
  const repeat = 'biweekly from 2027-01-08 at 15:00';
  const at = (month, d) => new Date(2027, month, d, 15).getTime();
  assert.equal(nextRun(repeat, now), at(0, 8));
  assert.equal(nextRun(repeat, at(0, 8)), at(0, 22));
  assert.equal(nextRun(repeat, at(0, 15)), at(0, 22));
  assert.equal(nextRun(repeat, at(2, 5)), at(2, 19));
  assert.equal(nextRun('biweekly from 2026-12-06 at 09:00', now), new Date(2027, 0, 3, 9).getTime());
  assert.equal(nextRun('biweekly from 2026-12-06 at 11:00', now), day(20, 11));
});

test('a schedule is shown in words', () => {
  assert.equal(describeRepeat('biweekly from 2027-01-08 at 3pm'), 'every other Fri at 3 PM');
  assert.equal(describeRepeat('weekdays at 09:00'), 'weekdays at 9 AM');
  assert.equal(describeRepeat('mon,wed,fri at 9am,14:30'), 'Mon, Wed and Fri at 9 AM and 2:30 PM');
  assert.equal(describeRepeat('every 1h'), 'every day, every hour');
  assert.equal(describeRepeat('weekdays every 2h 08:00-18:00'), 'weekdays, every 2 hours from 8 AM to 6 PM');
});

test("a schedule that can't be read, a time that doesn't exist and a repeat under 5 minutes are refused", () => {
  for (const repeat of ['', '0 9 * * *', 'weekdays', 'someday at 9am', 'daily at 25:00', 'daily at 13pm', 'daily at 9', 'every 1m', 'every 2d', 'every 1h 18:00-08:00', 'biweekly at 9am', 'biweekly from 2027-02-30 at 9am', 'weekdays from 2027-01-08 at 9am']) {
    assert.throws(() => daily({ repeat }), undefined, repeat);
  }
});

test('a job runs on its last day but not after it, and needs at least one run before then', () => {
  const job = daily({ repeat: 'daily at 09:00', until: '2026-12-21' });
  assert.equal(job.next, day(21, 9));
  assert.throws(() => daily({ until: '2026-12-19' }), /passed/);
  assert.throws(() => daily({ until: '2026-12-20' }), /wouldn't run/);
});

test('a job needs a name and something to do', () => {
  assert.throws(() => daily({ name: ' ' }), /name/);
  assert.throws(() => daily({ name: '...brief' }), /snoozed/);
  assert.throws(() => daily({ message: '' }), /what it should do/);
});

test("only a Claude agent's chat can be branched; a Codex agent's own chat can still take a job", () => {
  const codex = { ...lead, app: 'codex' };
  assert.throws(() => newJob(body(), { how: 'branch', lead: codex, from: 'x', name: 'x' }, { now }), /Only a Claude chat/);
  assert.equal(newJob(body(), { how: 'same', lead: codex }, { now }).chat.app, 'codex');
});

test('a new conversation gets a dated folder of its own', () => {
  const used = new Set(['/r/adhoc/2026-12-20-daily-brief']);
  assert.equal(newChat({ name: 'Daily brief' }, { repos: '/r', today: '2026-12-20', used }).cwd, '/r/adhoc/2026-12-20-daily-brief-2');
});

test('changing when a job repeats moves its next run; pausing drops it, and resuming picks the next time from now', () => {
  const job = daily();
  const edited = { ...job, ...CHANGES.edit(job, { repeat: 'daily at 18:00' }, now) };
  assert.equal(edited.next, day(20, 18));
  const paused = { ...edited, ...CHANGES.pause(edited) };
  assert.deepEqual([paused.state, paused.next], ['paused', null]);
  assert.equal({ ...paused, ...CHANGES.edit(paused, { repeat: 'daily at 20:00' }, now) }.next, null);
  assert.equal({ ...paused, ...CHANGES.resume(paused, {}, day(22, 19)) }.next, day(23, 18));
});

test("editing a job's words alone leaves its next run where it was", () => {
  const job = { ...daily(), next: day(20, 11) };
  assert.equal({ ...job, ...CHANGES.edit(job, { message: 'And today?' }, now) }.next, day(20, 11));
});

test('a run tells the agent its message, how to report back, and when the next run is', () => {
  const job = daily();
  const said = runMessage(job, { report: 'overlord.sh job report' });
  assert.match(said, /^\[Scheduled run: Daily brief\]\n\nWhat did I do yesterday\?/);
  assert.ok(said.includes(`overlord.sh job report ${job.id} <quiet|news|done>`));
  assert.match(said, /The next run is Mon, Dec 21.*9:00.*AM/);
  assert.match(runMessage({ ...job, next: null }), /This is its last run/);
});

test("a branch is told that the chat it came from carries on without it", () => {
  assert.match(runMessage(watch()), /branch of "plan - spring planting".*don't continue its work/);
  assert.doesNotMatch(runMessage(watch('same')), /branch of/);
});

const argv = (record) => record.leads[0].argv.filter((a) => !a.startsWith('CLAUDE_CODE_SHELL='));

test("a job's first run starts a new agent on the message; later ones go on with its conversation, as it last ran, without permission prompts", () => {
  const job = daily();
  assert.deepEqual(argv(launchRecord(job, 'hi')), ['claude', '--name', 'daily-brief', '--dangerously-skip-permissions', 'hi']);
  const later = { ...job, chat: { ...job.chat, lead: { ...lead, session: 's-brief', argv: ['claude', '--resume', 's-brief', '--effort', 'high'] } } };
  assert.deepEqual(argv(launchRecord(later, 'hi')), ['claude', '--resume', 's-brief', '--dangerously-skip-permissions', '--effort', 'high', 'hi']);
});

test("a job's own chat the user marked urgent is still urgent when its next run reopens it", () => {
  const ran = (more) => ({ ...daily(), chat: { ...daily().chat, lead: { ...lead, ...more } } });
  assert.equal(launchRecord(ran({ urgent: true })).leads[0].urgent, true);
  assert.equal(launchRecord(ran({})).leads[0].urgent, false);
});

test("a branch runs on its copy of the conversation, with the original's effort and model, or copies it as it starts if that wasn't done before", () => {
  const job = watch();
  const copied = { ...job, chat: { ...job.chat, lead: branchedLead(job, 's-copy') } };
  assert.deepEqual(argv(launchRecord(copied, 'hi')), ['claude', '--resume', 's-copy', '--dangerously-skip-permissions', '--effort', 'high', '--model', 'opus', 'hi']);
  assert.deepEqual(argv(launchRecord(job, 'hi')), ['claude', '--resume', 's-plan', '--fork-session', '--dangerously-skip-permissions', '--effort', 'high', '--model', 'opus', 'hi']);
});

test("an agent's report is kept in one line for the run under way, and refused when there is none", () => {
  const job = { ...daily(), run: { at: now, report: null } };
  assert.deepEqual(reportOn(job, 'news', 'Two new\nerrors').run.report, { result: 'news', text: 'Two new errors' });
  assert.throws(() => reportOn(job, 'fine', 'x'), /one of/);
  assert.throws(() => reportOn(job, 'quiet', ' '), /one line/);
  assert.throws(() => reportOn(daily(), 'quiet', 'x'), /no run under way/);
});

test('a change to a job keeps what another change saved meanwhile', async () => {
  const dir = await folder();
  const { id } = await saveJob(dir, daily());
  await updateJob(dir, id, () => ({ run: { at: now, report: null } }));
  await updateJob(dir, id, (job) => ({ ...reportOn(job, 'quiet', 'nothing'), chat: { open: { address: 't9' } } }));
  const [job] = await listJobs(dir);
  assert.equal(job.run.report.result, 'quiet');
  assert.deepEqual([job.chat.open.address, job.chat.cwd], ['t9', '/r/adhoc/brief']);
});

test("a deleted job's own conversation can be reopened from Recently closed once it has run; another agent's isn't listed there", async () => {
  const [dir, closed] = [await folder(), await folder()];
  const ran = { runs: [{ at: now, result: 'quiet', text: 'x' }] };
  const own = await saveJob(dir, { ...daily(), ...ran, chat: { ...daily().chat, lead: { ...lead, session: 's-brief' } } });
  const borrowed = await saveJob(dir, { ...watch('same'), ...ran });
  await deleteJob(dir, own.id, closed);
  await deleteJob(dir, borrowed.id, closed);
  assert.deepEqual(await listJobs(dir), []);
  assert.deepEqual((await listClosed(closed)).map((r) => [r.name, r.leads[0].session]), [['Daily brief', 's-brief']]);
});

test("a fleet isn't new for the user while a scheduled run is under way in it or just closed, nor after a run in an agent's own chat that found nothing", () => {
  const fleets = [{ id: 'tb7', agents: [{ address: 't7', turn: 5, unseen: true }] }, { id: 'tb8', agents: [{ address: 't8', turn: 1, unseen: true }] }];
  const mark = (job, chat) => markJobs(fleets, [{ ...job, chat: { ...job.chat, ...chat } }]).map((f) => [f.agents[0].scheduled ?? null, f.agents[0].unseen]);
  const open = { address: 't7' };
  const other = [null, true];
  assert.deepEqual(mark({ ...daily(), run: { at: now } }, { open }), [['running', false], other]);
  assert.deepEqual(mark(daily(), { open: null, was: 't7' }), [['running', false], other]);
  assert.deepEqual(mark(daily(), { open }), [other, other]);
  assert.deepEqual(mark(watch('same'), { open, quiet_turn: 5 })[0], ['quiet', true]);
  assert.deepEqual(mark(watch('same'), { open, quiet_turn: 4 })[0], other);
});
