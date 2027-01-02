import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandOf, factsKey, factsOf, standingFrom, standingPrompt, standings } from './standing.mjs';
import { rowStanding, waitsFor, withoutStanding } from './web/src/standing.js';

const agent = (address, state, fields = {}) => ({ address, state, app: 'claude-code', turn: 1, since_ms: 1000, reply: { text: `${address} said`, at: 1000 }, ...fields });
const program = (address, name) => ({ address, name, app: 'bash', state: 'live', since_ms: 1000 });
const fleet = (agents, worker_rows = [], fields = {}) => ({ id: 'f', name: 'ship it', agents, worker_rows, ...fields });
const form = (fields) => JSON.stringify({ line: 'Waiting for the build', state: 'waiting', by: '', show: '', ...fields });

test('a fleet waits only for a program that runs, or an agent\'s background task', () => {
  const facts = factsOf(fleet([agent('t1', 'done')], [program('t2', 'watch-ci')]));
  assert.equal(standingFrom(facts, form({ by: 't2' })).state, 'waiting');
  assert.equal(standingFrom(facts, form({ by: 't9' })).state, null);
  assert.equal(standingFrom(facts, form({ by: 't1' })).state, null);
  const background = factsOf(fleet([agent('t1', 'done', { background: 'watching the build' })]));
  assert.equal(standingFrom(background, form({ by: 't1' })).by, 't1');
});

test('A standing report that omits the dependency can use the only known background task', () => {
  const background = agent('t1', 'done', { background: 'Checking the glaze samples' });
  const facts = factsOf(fleet([background]));
  assert.equal(standingFrom(facts, form({})).by, 't1');
  const several = factsOf(fleet([background, { ...background, address: 't2' }]));
  assert.equal(standingFrom(several, form({})).by, null);
});

test('the model can\'t call a fleet done while an agent works, nor working when none does', () => {
  const busy = factsOf(fleet([agent('t1', 'done')], [agent('t2', 'working')]));
  assert.equal(standingFrom(busy, form({ line: 'Done: shipped', state: 'finished' })), null);
  const still = factsOf(fleet([agent('t1', 'done')]));
  assert.deepEqual(standingFrom(still, form({ line: 'Testing', state: 'working' })), { state: null, line: 'Testing', by: null, show: null });
});

test('a line that says "Done" for a fleet with work left is dropped', () => {
  const facts = factsOf(fleet([agent('t1', 'done')]));
  assert.equal(standingFrom(facts, form({ line: 'Done: checked; the tester reruns it', state: 'person' })), null);
  assert.equal(standingFrom(facts, form({ line: 'Done: checked', state: 'finished' })).line, 'Done: checked');
});

test('an answer that isn\'t the form gives nothing', () => {
  const facts = factsOf(fleet([agent('t1', 'done')]));
  for (const answer of [null, 'no', '{', form({ line: '' }), form({ state: 'asleep' })]) assert.equal(standingFrom(facts, answer), null);
});

test('a fleet is read again for a new message, state or program, not for each step or as time passes', () => {
  const key = (...args) => factsKey(factsOf(fleet(...args)));
  const before = key([agent('t1', 'working', { msg: 'Reading a' })], [program('t2', 'ci')]);
  assert.equal(key([agent('t1', 'working', { msg: 'Reading b' })], [program('t2', 'ci')]), before);
  assert.notEqual(key([agent('t1', 'done')], [program('t2', 'ci')]), before);
  assert.notEqual(key([agent('t1', 'working')], []), before);
  assert.notEqual(key([agent('t1', 'working', { reply: { text: 'new', at: 2000 } })], [program('t2', 'ci')]), before);
});

test('the model reads what a working agent was asked, and never a program\'s arguments', () => {
  const about = () => ({ user: 'old request', asked: 'Fix the header', said: 'On it' });
  const commands = new Map([['t2', commandOf(['/bin/sh', 'scripts/watch-ci.sh', '--token', 'hunter2/x.y'])]]);
  const prompt = standingPrompt(factsOf(fleet([agent('t1', 'working')], [program('t2', 'ci')]), { about, commands }), 61_000);
  assert.match(prompt, /Fix the header/);
  assert.match(prompt, /t2 "ci" \(sh watch-ci\.sh\), started 1 minutes ago/);
  assert.doesNotMatch(prompt, /hunter2/);
  assert.equal(commandOf(['bash', '-c', 'PASSWORD=x run']), 'bash');
  assert.equal(commandOf(['python3', '-m', 'http.server', '80']), 'python3 http.server');
});

test('a fleet with no agent has nothing to read', () => {
  assert.equal(factsOf(fleet([program('t1', 'server')])), null);
});

test('facts that change during a reading are read next, and the old line stays meanwhile', async () => {
  const asked = [];
  const kept = standings({ ask: (facts) => new Promise((resolve) => asked.push(() => resolve({ line: facts.agents[0].text }))) });
  const say = (text, at) => kept.want('f', factsOf(fleet([agent('t1', 'done', { reply: { text, at } })])));
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  say('one', 1);
  say('two', 2);
  say('two', 2);
  assert.equal(asked.length, 1);
  asked[0]();
  await settle();
  assert.equal(kept.of('f').line, 'one');
  assert.equal(asked.length, 2);
  asked[1]();
  await settle();
  assert.equal(kept.of('f').line, 'two');
  assert.equal(asked.length, 2);
  kept.keep([]);
  assert.equal(kept.of('f'), null);
});

test('a reading that fails takes the old line off and is tried again', async () => {
  let calls = 0;
  const kept = standings({ retryMs: 30, ask: async () => { if (++calls === 2) throw new Error('gone'); return { line: `read ${calls}` }; } });
  const say = (at) => kept.want('f', factsOf(fleet([agent('t1', 'done', { reply: { text: 'x', at } })])));
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  say(1);
  await settle();
  say(2);
  await settle();
  assert.equal(kept.of('f'), null);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(kept.of('f').line, 'read 3');
});

test('the first row shows the line and the message the model picked; a question or a stuck lead speaks for itself', () => {
  const lead = agent('t1', 'done');
  const worker = agent('t2', 'done');
  const f = fleet([lead, agent('t3', 'done')], [worker], { standing: { line: 'Testing', state: 'working', show: 't2' } });
  assert.deepEqual(rowStanding(f, lead, 0, null), { line: 'Testing', from: worker });
  assert.deepEqual(rowStanding(f, f.agents[1], 1, null), { line: null, from: f.agents[1] });
  assert.deepEqual(rowStanding(f, lead, 0, 'Merge it?'), { line: null, from: lead });
  const stuck = agent('t1', 'blocked');
  assert.equal(rowStanding({ ...f, agents: [stuck] }, stuck, 0, null).line, null);
  assert.equal(rowStanding({ ...f, standing: { ...f.standing, show: 't3' } }, lead, 0, null).from, lead);
});

test('a fleet stops waiting as soon as what it waits for ends', () => {
  const standing = { state: 'waiting', line: 'Waiting for the build', by: 't2' };
  assert.equal(waitsFor(fleet([agent('t1', 'done')], [program('t2', 'ci')], { standing })).address, 't2');
  assert.equal(waitsFor(fleet([agent('t1', 'done')], [], { standing })), null);
});

test('with the AI status off, a row shows its lead and a fleet waits for nothing', () => {
  const lead = agent('t1', 'done');
  const [f] = withoutStanding([fleet([lead], [program('t2', 'ci')], { standing: { state: 'waiting', line: 'Waiting for the build', by: 't2' } })]);
  assert.deepEqual(rowStanding(f, lead, 0, null), { line: null, from: lead });
  assert.equal(waitsFor(f), null);
});

test('a fleet can wait for another fleet, while that one goes on without the user', () => {
  const one = fleet([agent('t1', 'done')], [], { id: 'one', name: 'garden-1' });
  const two = (state, fields) => fleet([agent('t2', state)], [], { id: 'two', name: 'garden-2', ...fields });
  const boss = fleet([agent('t0', 'done')], [], { id: 'boss', name: 'overlord', overlord: true });
  const facts = factsOf(one, { fleets: [boss, one, two('working')] });
  assert.match(standingPrompt(facts), /- F1 "garden-2" \(led by t2\)/);
  const standing = standingFrom(facts, form({ line: 'Waiting for garden-2', by: 'F1' }));
  assert.deepEqual([standing.state, standing.by], ['waiting', 'two']);
  assert.equal(standingFrom(facts, form({ by: 'F2' })).state, null);

  const waits = (other) => waitsFor({ ...one, standing }, other ? [{ ...one, standing }, other] : [one])?.name ?? null;
  const watching = (fields) => fleet([agent('t2', 'done')], [program('t9', 'watch')], { id: 'two', name: 'garden-2', standing: { state: 'waiting', by: 't9' }, ...fields });
  assert.equal(waits(two('working')), 'garden-2');
  // A watcher keeps going. A person or the passage of time does not count as running work.
  assert.equal(waits(two('done', { standing: { state: 'person' } })), null);
  assert.equal(waits(watching()), 'garden-2');
  // Snoozing hides a fleet from the user; it still goes on.
  assert.equal(waits(watching({ name: '...9am, garden-2', snooze: { until: 5, name: 'garden-2' } })), 'garden-2');
  // It wants something from the user, but its watcher runs on meanwhile.
  const both = watching({ standing: { state: 'user', by: 't9' } });
  assert.equal(waits(both), 'garden-2');
  assert.equal(waitsFor(both), null);
  // Nothing goes on there, or only the user can move it.
  assert.equal(waits(null), null);
  assert.equal(waits(watching({ worker_rows: [] })), null);
  assert.equal(waits(two('done', { standing: { state: 'finished' } })), null);
  assert.equal(waits(two('done', { standing: { state: 'user' } })), null);
  assert.equal(waits(two('blocked')), null);
  assert.equal(waits(two('done', { standing: { state: 'waiting', by: 'one' } })), null);
});
