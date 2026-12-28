import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CHANGES, newJob, readJob, reportOn, saveJob, updateJob } from './jobs.mjs';
import { jobRunner } from './jobrun.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const nineAm = new Date(2026, 11, 21, 9).getTime();
const leadOf = (address, session, app = 'claude-code') => ({ address, app, name: null, cwd: '/r/x', session, unseen: false, argv: ['claude', '--resume', session] });

// A board with agents in it, and the runner on a folder of real job files.
// `world.did` lists what the runner had done to the agents.
async function world(...jobs) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jobrun-'));
  for (const job of jobs) await saveJob(dir, job);
  const w = { time: nineAm, fleets: [], suspended: [], did: [], fails: null, labels: {} };
  const find = (address) => w.fleets.find((f) => f.agents[0].address === address)?.agents[0];
  w.open = (address, session, more = {}) => {
    const { fleet = {}, ...agent } = more;
    w.fleets.push({ id: `tb-${address}`, name: address, priority: w.fleets.length + 1, snooze: null, ...fleet, session, agents: [{ address, app: 'claude-code', state: 'done', turn: 1, unseen: false, since_ms: w.time, latest: '', ...agent }] });
  };
  w.agent = find;
  w.answers = (address, more = {}) => Object.assign(find(address), { state: 'done', turn: find(address).turn + 1, unseen: true, since_ms: w.time, reply: { text: 'All quiet.\nMore.' } }, more);
  w.gone = (address) => { w.fleets = w.fleets.filter((f) => f.agents[0].address !== address); };
  w.reports = (result, text = 'as before') => updateJob(dir, jobs[0].id, (job) => reportOn(job, result, text));
  const tick = jobRunner({
    dir,
    now: () => w.time,
    log: () => {},
    facts: async (address) => ({ address, turn: find(address).turn, status: { state: find(address).state }, labels: w.labels }),
    noteLead: async ({ address }) => leadOf(address, w.fleets.find((f) => f.agents[0].address === address).session),
    finalLead: async (lead) => lead,
    branch: async () => { w.did.push('branch'); if (w.fails) throw new Error(w.fails); return 's-copy'; },
    hc: async (args) => {
      w.did.push(args[0] === 'send' ? `send ${args[1]}` : args.join(' '));
      if (args[0] === 'send') Object.assign(find(args[1]), { state: 'working' });
    },
    overlord: async (args) => {
      w.did.push(args.filter((a) => !jobs.some((j) => j.id === a)).join(' '));
      if (w.fails) throw new Error(w.fails);
      if (args[0] === 'retire') w.gone(args[1]);
      if (args[0] === 'resume') { w.suspended = []; w.open('t50', 's-chat'); return JSON.stringify({ leads: ['t50'] }); }
      if (args[0] !== 'job') return '{}';
      const job = await readJob(dir, args[2]);
      const address = `t${100 + w.did.length}`;
      w.open(address, job.chat.lead?.session ?? 's-new', { state: 'working', turn: 0 });
      return JSON.stringify({ leads: [address] });
    },
  });
  // The board looks again `later` ms on, and the runner acts on what it sees.
  w.look = async (later = 5000) => {
    w.time += later;
    const board = structuredClone({ fleets: w.fleets, suspended: w.suspended });
    const notes = Object.fromEntries(w.fleets.map((f) => [f.id, { leads: [leadOf(f.agents[0].address, f.session)] }]));
    await tick({ board, notes, asOf: w.time });
    await new Promise((resolve) => setTimeout(resolve, 5));
    return w.job();
  };
  w.job = (i = 0) => readJob(dir, jobs[i].id);
  w.change = (how) => updateJob(dir, jobs[0].id, how);
  return w;
}

const make = (how, more = {}) => newJob(
  { name: 'Watch', message: 'Check it', repeat: 'daily every 1h', tell: 'changes', ...more },
  how === 'new' ? { how, app: 'claude-code', cwd: '/r/x', name: 'watch' } : { how, lead: leadOf('t1', 's-chat'), from: 'plan', name: 'watch', open: how === 'same' ? { address: 't1', tab: 'tb-t1', at: nineAm } : null },
  { now: nineAm - 30 * MINUTE },
);

test('a job does nothing until its time comes, then opens its conversation on its message and waits for the next time', async () => {
  const w = await world(make('new'));
  w.time = nineAm - 20 * MINUTE;
  await w.look();
  assert.deepEqual(w.did, []);
  w.time = nineAm;
  const job = await w.look();
  assert.deepEqual(w.did, ['job open --run']);
  assert.ok(job.run);
  assert.equal(job.next, nineAm + HOUR);
});

test("a run that found nothing closes the job's own conversation, ready to go on with at the next run", async () => {
  const w = await world(make('new'));
  await w.look();
  const address = w.fleets[0].agents[0].address;
  await w.look();
  await w.reports('quiet', 'no new errors');
  w.answers(address);
  let job = await w.look();
  assert.equal(job.run, null);
  job = await w.look();
  assert.equal(w.did.at(-1), `retire ${address} --yes --only-fleet`);
  assert.deepEqual(job.runs.map((r) => [r.result, r.text]), [['quiet', 'no new errors']]);
  assert.deepEqual([job.chat.open, job.chat.lead.session], [null, 's-new']);
});

test('a run with news leaves its conversation open for the user, and the next run goes on in it', async () => {
  const w = await world(make('new'));
  await w.look();
  const address = w.fleets[0].agents[0].address;
  await w.look();
  await w.reports('news', 'errors doubled');
  w.answers(address);
  await w.look();
  await w.look();
  assert.ok(w.agent(address));
  w.time = nineAm + HOUR;
  await w.look();
  assert.equal(w.did.at(-1), `send ${address}`);
});

test('a job that tells the user every time leaves a quiet run open too', async () => {
  const w = await world(make('new', { tell: 'always' }));
  await w.look();
  const address = w.fleets[0].agents[0].address;
  await w.reports('quiet');
  w.answers(address);
  await w.look();
  await w.look();
  assert.ok(w.agent(address));
});

test("a run whose agent doesn't say how it went counts as news, with the start of its reply", async () => {
  const w = await world(make('new'));
  await w.look();
  w.answers(w.fleets[0].agents[0].address);
  const job = await w.look();
  assert.deepEqual(job.runs.map((r) => [r.result, r.text]), [['news', 'All quiet.']]);
});

test("a run isn't over while its agent still has something running in the background, unless it has reported", async () => {
  const w = await world(make('new'));
  await w.look();
  const address = w.fleets[0].agents[0].address;
  w.answers(address, { background: 'npm test' });
  assert.ok((await w.look()).run);
  await w.reports('news');
  assert.equal((await w.look()).run, null);
});

test("a job in an agent's own chat writes to it, never closes it, and a quiet run doesn't mark it as new", async () => {
  const w = await world(make('same'));
  w.open('t1', 's-chat', { turn: 4 });
  await w.look();
  await w.reports('quiet');
  w.answers('t1');
  await w.look();
  await w.look();
  assert.deepEqual(w.did, ['send t1', 'label t1 herdr.seen=5']);
});

test("a quiet run leaves a chat marked as new when the user hadn't read it before the run", async () => {
  const w = await world(make('same'));
  w.open('t1', 's-chat', { unseen: true });
  await w.look();
  await w.reports('quiet');
  w.answers('t1');
  await w.look();
  assert.deepEqual(w.did, ['send t1']);
});

test('a quiet run stays open when the user opened its tab during the run, or wrote to it since', async () => {
  const opened = await world(make('new'));
  await opened.look();
  opened.labels = { 'herdr.seen': '0' };
  await opened.reports('quiet');
  opened.answers(opened.fleets[0].agents[0].address);
  await opened.look();
  await opened.look();
  assert.equal(opened.fleets.length, 1);

  const wrote = await world(make('new'));
  await wrote.look();
  const { address } = wrote.fleets[0].agents[0];
  await wrote.reports('quiet');
  wrote.answers(address);
  await wrote.look();
  wrote.agent(address).state = 'working';
  await wrote.look();
  wrote.answers(address);
  await wrote.look();
  assert.equal(wrote.fleets.length, 1);
});

test("a job waits while its chat is busy or waiting on the user, and runs once it's free", async () => {
  const w = await world(make('same'));
  w.open('t1', 's-chat', { state: 'working' });
  assert.match((await w.look()).waiting, /busy/);
  w.agent('t1').state = 'blocked';
  assert.match((await w.look()).waiting, /waiting on you/);
  w.agent('t1').state = 'done';
  const job = await w.look();
  assert.deepEqual([w.did, job.waiting], [['send t1'], null]);
});

test('when the last run is still going as the next comes round, that one is skipped and the job says so', async () => {
  const w = await world(make('new'));
  await w.look();
  w.time = nineAm + HOUR;
  const job = await w.look();
  assert.deepEqual([w.did.length, job.skipped.at, job.next], [1, nineAm + HOUR, nineAm + 2 * HOUR]);
  assert.match(job.skipped.why, /still going/);
});

test('after the Mac was off for several runs, the job runs once', async () => {
  const w = await world(make('new'));
  w.time = nineAm + 5 * HOUR + 10 * MINUTE;
  const job = await w.look();
  assert.deepEqual([w.did.length, job.next], [1, nineAm + 6 * HOUR]);
});

test('a job ends when its agent says it has met its goal, and leaves the result open for the user', async () => {
  const w = await world(make('new'));
  await w.look();
  await w.reports('done', 'every check passed');
  w.answers(w.fleets[0].agents[0].address);
  await w.look();
  const job = await w.look();
  assert.deepEqual([job.state, job.next, job.runs[0].result, w.fleets.length], ['finished', null, 'done', 1]);
});

test('the last run before its last day ends is shown to the user even if it found nothing, and the job finishes', async () => {
  const w = await world(make('new', { repeat: 'daily at 09:00', until: '2026-12-21' }));
  await w.look();
  await w.reports('quiet');
  w.answers(w.fleets[0].agents[0].address);
  await w.look();
  const job = await w.look();
  assert.deepEqual([job.state, w.fleets.length], ['finished', 1]);
});

test("a run that can't start is tried again after 10 minutes, and after three tries shows as failed until the next run", async () => {
  const w = await world(make('new', { repeat: 'daily at 09:00' }));
  w.fails = 'herdr-app showed no tab';
  let job = await w.look();
  assert.match(job.waiting, /herdr-app showed no tab/);
  await w.look(5 * MINUTE);
  assert.equal(w.did.length, 1);
  await w.look(6 * MINUTE);
  job = await w.look(11 * MINUTE);
  assert.deepEqual([w.did.length, job.runs[0].result, job.next], [3, 'failed', nineAm + 24 * HOUR]);
});

test("a run whose chat closes before it finishes is noted as stopped, and the job keeps its schedule", async () => {
  const w = await world(make('new'));
  await w.look();
  w.gone(w.fleets[0].agents[0].address);
  await w.look(2 * MINUTE);
  const job = await w.job();
  assert.deepEqual([job.run, job.runs[0].result, job.state, job.next], [null, 'stopped', 'on', nineAm + HOUR]);
});

test('a job follows its conversation when its fleet is restarted or reopened under another address', async () => {
  const w = await world(make('same'));
  w.open('t1', 's-chat');
  await w.look();
  w.gone('t1');
  w.open('t9', 's-chat', { state: 'working', turn: 0 });
  await w.look();
  await w.reports('news');
  w.answers('t9');
  const job = await w.look();
  assert.deepEqual([job.chat.open.address, job.runs[0].result], ['t9', 'news']);
});

test('a job in the chat of a suspended fleet resumes that fleet, then sends its message', async () => {
  const w = await world(make('same'));
  w.suspended = [{ id: 'tb-old', leads: [{ session: 's-chat' }] }];
  w.time += 10 * MINUTE;
  await w.look();
  await w.look();
  assert.deepEqual(w.did, ['resume tb-old', 'send t50']);
});

test('news in a snoozed fleet wakes it', async () => {
  const w = await world(make('same'));
  w.open('t1', 's-chat', { fleet: { snooze: { until: null, name: 'plan' } } });
  await w.look();
  await w.reports('news');
  w.answers('t1');
  await w.look();
  assert.equal(w.did.at(-1), 'wake t1');
});

test('a branch copies its conversation once, when the job is made, before any run', async () => {
  const w = await world(make('branch'));
  w.time = nineAm - 20 * MINUTE;
  await w.look();
  let job = await w.look();
  assert.deepEqual([w.did, job.chat.lead.session, job.chat.prepare], [['branch'], 's-copy', null]);
  w.time = nineAm;
  job = await w.look();
  assert.deepEqual(w.did, ['branch', 'job open --run']);
});

test("a branch that couldn't be copied ahead of time still runs when it's due", async () => {
  const w = await world(make('branch'));
  w.fails = 'no answer';
  await w.look();
  w.fails = null;
  const job = await w.look();
  assert.deepEqual([w.did, job.chat.lead], [['branch', 'job open --run'], null]);
});

test("'Run now' runs a job at once, even a paused one, which stays paused", async () => {
  const w = await world(make('new'));
  w.time = nineAm - 20 * MINUTE;
  await w.change((job) => CHANGES.pause(job));
  await w.change((job) => CHANGES.run(job));
  const job = await w.look();
  assert.deepEqual([w.did, job.state, job.next], [['job open --run'], 'paused', null]);
});

test('two jobs in one chat take turns', async () => {
  const w = await world(make('same'), { ...make('same', { name: 'Other' }), created_at: nineAm });
  w.open('t1', 's-chat');
  await w.look();
  assert.deepEqual(w.did, ['send t1']);
  await w.reports('quiet');
  w.answers('t1');
  await w.look();
  await w.look();
  assert.deepEqual(w.did.filter((d) => d.startsWith('send')), ['send t1', 'send t1']);
  assert.ok((await w.job(1)).run);
});
