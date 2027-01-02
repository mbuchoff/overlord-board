import { backFromSnooze, blockedWorkers, isAgent } from './format.js';
import { ownDependency, waitsFor } from './standing.js';
import { atWork } from './working.js';

// An agent's open question: the last paragraph of its reply, when that
// paragraph is a question. Agents ask the user in a paragraph of its own at
// the end of a reply. Null when the reply ends any other way.
export function openQuestion(text) {
  if (typeof text !== 'string') return null;
  const body = text.trim();
  if (body.endsWith('```')) return null;
  const paragraphs = body.split(/\n\s*\n/);
  const last = paragraphs[paragraphs.length - 1].trim();
  return /\?[*_)"'”’]*$/.test(last) ? last : null;
}

// A reply with its closing question taken off, to show under the question.
export function withoutQuestion(text) {
  const paragraphs = text.trim().split(/\n\s*\n/);
  return paragraphs.slice(0, -1).join('\n\n');
}


// The key that marks one reply as dealt with ("Got it") in this browser: the
// agent and the reply. It covers the reply's question and the reply itself
// as a new answer, so "Got it" takes the entry off at once, without waiting
// for the server to count the answer as read. A newer reply has a new key.
export function questionKey(agent) {
  const key = `${agent.address}@${agent.reply?.at}`;
  // Keep the wake attached to this reply when a turn ends without replacing it.
  const wake = agent.wake_id ?? (agent.snooze_ended ? agent.woke_turn : null);
  return wake == null ? key : `${key}@wake@${wake}`;
}

export const sentKey = (key) => `sent:${key}`;
const dealtWith = (dismissed, key) => dismissed.has(key) || dismissed.has(sentKey(key));

// Got it on the same reply, either before snoozing or after an earlier wake.
function readBeforeWake(agent, dismissed) {
  const key = `${agent.address}@${agent.reply.at}`;
  return dismissed.has(key) || [...dismissed].some((mark) => mark.startsWith(`${key}@wake@`));
}

// The question an agent has open for the user, or null. An agent working
// again has most likely had its question answered; the overlord gets several
// messages at once, so its question stays while it works.
export function questionOf(fleet, agent, dismissed = new Set()) {
  if (agent.state === 'blocked' || agent.state === 'error') return null;
  if (agent.state === 'working' && !fleet.overlord) return null;
  if (dealtWith(dismissed, questionKey(agent))) return null;
  return openQuestion(agent.reply?.text);
}

// Whether a reply is only progress, as the board's model read it (`kind`,
// needless.mjs): 'settled' also confirms that an earlier request is dealt with.
const isProgress = (reply) => reply?.kind === 'nothing' || reply?.kind === 'settled';

// Whether an agent's new answer is only progress, or is still being read: it
// isn't listed for that moment, so it can't flash by. An answer whose snooze
// just ended shows whatever it says: the user asked to see it then.
const isNeedless = (agent) => !backFromSnooze(agent) && (isProgress(agent.reply) || agent.reply?.kind === 'checking');

// Whether an earlier reply ({ at, asks }) still waits for the user after an
// answer that's only progress: not once they've written to the agent since,
// nor a request that the answer confirms is dealt with.
const stillWaits = (earlier, reply) => !(reply.user_at > earlier.at) && !(earlier.asks && reply.kind === 'settled');

// Why an agent needs the user, and what to show: blocked on a question in its
// tab, failed, asking a question, or with an answer the user hasn't read. A
// question comes with the whole reply it ends, which explains it. With
// `hideNeedless`, an answer that's only progress isn't listed, but a reply
// before it that still waits for the user is.
function needOf(fleet, agent, dismissed, hideNeedless) {
  if (agent.state === 'blocked') return { why: 'blocked', text: agent.latest ?? null };
  if (agent.state === 'error') return { why: 'error', text: agent.latest ?? null };
  // A scheduled run isn't for the user until it's over, nor if it found nothing.
  if (agent.scheduled && !backFromSnooze(agent)) return null;
  const question = questionOf(fleet, agent, dismissed);
  if (question) return { why: 'question', text: agent.reply.text, question };
  // The overlord answering only notes that agents exited (the user closing
  // fleets it started) has nothing new for the user.
  if (fleet.overlord && agent.reply?.quiet) return null;
  if (agent.state !== 'working' && (agent.unseen || backFromSnooze(agent)) && !dealtWith(dismissed, questionKey(agent))) {
    if (hideNeedless && isNeedless(agent)) {
      const { pending } = agent.reply;
      if (!pending || !stillWaits(pending, agent.reply)) return null;
      const key = questionKey({ ...agent, reply: pending });
      if (dealtWith(dismissed, key)) return null;
      const asked = openQuestion(pending.text);
      return { why: asked ? 'question' : 'answer', text: pending.text, question: asked ?? undefined, at: pending.at, key, asks: pending.asks };
    }
    const wasRead = backFromSnooze(agent) && agent.reply?.at != null && readBeforeWake(agent, dismissed);
    return { why: wasRead ? 'woken' : 'answer', text: agent.reply?.text ?? agent.latest ?? null };
  }
  return null;
}

// Marks an entry the user just sent a reply from: the agent as it was then.
// Once it does anything new (starts work on the reply, answers, fails again),
// the key no longer matches and the agent can be listed again.
export const repliedKey = (agent) => `${questionKey(agent)}|${agent.state}|${agent.turn}|${agent.since_ms}`;

// The order of "Needs you": fleets the user marked urgent first, then the
// rest, each highest priority first.
const byUrgency = (a, b) => Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)) || (a.priority ?? Infinity) - (b.priority ?? Infinity);

// Every lead that needs the user, in that order, and every worker blocked on
// a prompt (`worker` is true), ahead of its fleet's leads, whose own message
// may only say that it's waiting. A worker's answers and failures are for its
// lead, so they aren't listed. Leaves out snoozed fleets, replies the user marked "Got it" (keys in `dismissed`) and agents
// just sent a reply from the list (keys in `replied`).
export function needsYou(fleets, dismissed = new Set(), replied = new Set(), { hideNeedless = false } = {}) {
  return [...fleets].sort(byUrgency).flatMap((fleet) => (fleet.snooze ? [] : [
    ...blockedWorkers(fleet).map((agent) => ({ fleet, agent, why: 'blocked', text: agent.latest ?? null, worker: true })),
    ...fleet.agents.flatMap((agent) => {
      const need = replied.has(repliedKey(agent)) ? null : needOf(fleet, agent, dismissed, hideNeedless);
      return need ? [{ fleet, agent, ...need }] : [];
    }),
  ]));
}

// Add one Nothing running entry only after restoring kept answers and questions.
export function withNothingRunning(needs, fleets, replied = new Set(), jobs = [], stalled = new Set(), dismissed = new Set()) {
  const listed = new Set(needs.map(({ fleet }) => fleet.id));
  const waiting = new Set(needs.filter(waitsOnUser).map(({ fleet }) => fleet.id));
  const scheduled = new Set(jobs.filter((job) => job.state === 'on' && job.next != null).map((job) => job.chat.address));
  const idle = fleets.flatMap((fleet) => {
    if (fleet.overlord || fleet.snooze || fleet.suspended || listed.has(fleet.id)) return [];
    if (fleet.agents.some((agent) => scheduled.has(agent.address) || replied.has(repliedKey(agent)) || (agent.reply?.kind === 'checking' && !dealtWith(dismissed, questionKey(agent))))) return [];
    if (atWork(fleet).length || ownDependency(fleet) || [...fleet.agents, ...(fleet.worker_rows ?? [])].some((agent) => agent.background)) return [];

    const leads = fleet.agents.filter(isAgent);
    const delivery = leads.find((agent) => stalled.has(repliedKey(agent)));
    const agent = delivery ?? leads.sort((a, b) => (b.reply?.at ?? 0) - (a.reply?.at ?? 0))[0];
    if (!agent) return [];
    return [{
      fleet, agent, why: 'idle', text: agent.reply?.text ?? agent.latest ?? null,
      key: `${questionKey(agent)}@idle`, stalled: Boolean(delivery),
      waitsFor: waitsFor(fleet, fleets, waiting)?.name ?? null,
    }];
  });
  return [...needs, ...idle].sort((a, b) => byUrgency(a.fleet, b.fleet));
}

// The new answers `hideNeedless` leaves off the list: { fleet, text }.
export function leftOut(fleets, dismissed = new Set(), replied = new Set()) {
  return needsYou(fleets, dismissed, replied)
    .filter(({ why, agent }) => why === 'answer' && isProgress(agent.reply) && isNeedless(agent))
    .map(({ fleet, text }) => ({ fleet, text }));
}

// The fleets with what's only progress, or still being read, taken out of the
// overlord's reply, which gathers several. Its key is then that of the last one
// left. With none left, the reply stays and counts as progress itself.
export function withoutProgress(fleets) {
  return fleets.map((fleet) => (!fleet.overlord ? fleet : {
    ...fleet,
    agents: fleet.agents.map((agent) => {
      const parts = agent.reply?.parts;
      if (!parts || backFromSnooze(agent)) return agent;
      const left = parts.filter((part) => !isProgress(part) && part.kind !== 'checking');
      if (left.length === parts.length) return agent;
      if (!left.length) return { ...agent, reply: { ...agent.reply, kind: parts.some((part) => part.kind === 'checking') ? 'checking' : 'nothing' } };
      return { ...agent, reply: { ...agent.reply, text: left.map((part) => part.text).join('\n\n---\n\n'), parts: left, at: left.at(-1).at, kind: left.at(-1).kind } };
    }),
  }));
}

// The fleets with the overlord's reply cut to what it has said since the user
// last dealt with its entry (the latest of its keys in `dismissed`), and when
// that was (`cleared_at`). Its reply is otherwise everything since the user's
// last message to it, so each new thing it says would bring the rest back.
export function sinceCleared(fleets, dismissed = new Set()) {
  return fleets.map((fleet) => {
    if (!fleet.overlord) return fleet;
    return {
      ...fleet,
      agents: fleet.agents.map((agent) => {
        const parts = agent.reply?.parts;
        if (!parts) return agent;
        const mine = `${agent.address}@`;
        const times = [...dismissed].map((key) => key.replace(/^sent:/, '')).filter((key) => key.startsWith(mine)).map((key) => Number(key.slice(mine.length))).filter(Number.isFinite);
        const cleared = Math.max(...times, 0);
        const fresh = parts.filter((part) => (part.at ?? Infinity) > cleared);
        if (fresh.length === parts.length) return agent;
        // All of it dealt with: one piece, so no part of it can come back.
        if (!fresh.length) return { ...agent, reply: { ...agent.reply, parts: undefined } };
        return { ...agent, reply: { ...agent.reply, text: fresh.map((part) => part.text).join('\n\n---\n\n'), parts: fresh, cleared_at: cleared } };
      }),
    };
  });
}

// Whether an entry on "Needs you" waits for the user to do something, rather
// than only having news to read, or being there because they added it: its
// fleet can still be getting on without them. One that couldn't be sorted
// counts as waiting.
export function waitsOnUser({ why, asks, agent }) {
  // A fleet waiting for another fleet can be listed as Nothing running while
  // its table spinner shows that the other fleet is working.
  if (why === 'added' || why === 'idle' || why === 'woken') return false;
  if (why !== 'answer') return true;
  return asks ?? !(agent.reply?.kind === 'news' || isProgress(agent.reply));
}

// Entries "Got it" takes off "Needs you": answers, questions and fleets the
// user added. Blocked and failed ones leave when the agent moves on.
export const canGotIt = (why) => why === 'question' || why === 'answer' || why === 'added' || why === 'woken';

// The entries a second press of a fleet's bell takes off "Needs you": all of
// that fleet's that "Got it" can, whether the user added them or they came by
// themselves. None for a fleet that's only blocked or failed.
export const removable = (needs, fleetId) => needs.filter((need) => need.fleet.id === fleetId && canGotIt(need.why));

// Entries focus mode's "Didn't need me" is offered on: an agent's reply, with
// or without a question (not one the user added, or a blocked or failed agent).
export const canMarkUnneeded = (why) => why === 'question' || why === 'answer';

// The record that puts a fleet's lead on "Needs you" when the user adds it
// from the fleet's page. Unlike an answer, it stays however many times the
// agent answers, until the user presses "Got it" or replies from the list.
export function addedRecord(agent, now) {
  return { address: agent.address, why: 'added', text: null, question: null, key: `${agent.address}@added@${now}`, turn: agent.turn ?? 0, at: now };
}

// "Needs you" as the page shows it: the entries that need the user now, and
// every answer or question it has already shown them that they haven't dealt
// with. An entry stays until the user presses "Got it" or replies (its key is
// in `handled`), the agent answers again (a newer turn; not for a fleet the
// user added), or its fleet closes,
// even if Herdr counts it as read or the agent gets busy with something else.
// Blocked and failed entries show only while the agent is blocked or failed.
// With `hideNeedless`, a newer answer that's only progress isn't listed, so it
// doesn't take the place of one that still waits for them either (stillWaits).
// Returns the entries, urgent fleets first and then highest priority first,
// and the records to keep for next time.
export function keepShown(live, shown, fleets, handled = new Set(), { hideNeedless = false, hidden = new Set() } = {}) {
  const leads = new Map();
  for (const fleet of fleets) for (const agent of fleet.agents) leads.set(agent.address, { fleet, agent });
  const needs = live.map((need) => ({ ...need, woken: backFromSnooze(need.agent), key: need.key ?? questionKey(need.agent) }));
  const listed = new Set(needs.map((need) => need.agent.address));
  const records = needs
    .filter(({ why }) => why === 'answer' || why === 'question' || why === 'woken')
    .map(({ agent, why, text, question, key, at, asks }) => ({
      address: agent.address, why, text, question, key, turn: agent.turn ?? 0,
      at: at ?? agent.reply?.at ?? agent.since_ms ?? null,
      asks: asks ?? (why === 'question' || agent.reply?.kind === 'ask'),
      ...(backFromSnooze(agent) && { woken: true }),
    }));
  for (const record of shown) {
    if (listed.has(record.address) || dealtWith(handled, record.key)) continue;
    const found = leads.get(record.address);
    // A newer turn replaces the entry, unless it was the overlord quietly
    // answering notes that agents exited, or a scheduled run that found nothing.
    // One with no answer of its own, such as a new effort level (/effort), doesn't.
    const quietSince = (found?.fleet.overlord && found.agent.reply?.quiet) || found?.agent.scheduled;
    const added = record.why === 'added';
    const sameReply = found?.agent.reply?.at != null && record.key === questionKey(found.agent);
    const newer = (found?.agent.turn ?? 0) > record.turn && !sameReply;
    const needless = hideNeedless && found && isNeedless(found.agent);
    const reply = found?.agent.reply;
    // Listed before the user turned the setting on, or while it was read.
    if (needless && !added && !newer && isProgress(reply) && record.key === questionKey(found.agent) && !record.woken) continue;
    const stillNew = needless && !found.fleet.overlord && stillWaits(record, reply);
    if (!found || (!added && newer && !quietSince && !stillNew)) continue;
    records.push(record);
    // An added fleet shows what its agent last said, however long ago it was added.
    const text = added ? found.agent.reply?.text ?? found.agent.latest ?? null : record.text;
    if (!found.fleet.snooze) needs.push({ fleet: found.fleet, agent: found.agent, why: record.why, text, question: record.question, key: record.key, at: record.at, asks: record.asks, woken: record.woken, kept: true });
  }
  needs.sort((a, b) => byUrgency(a.fleet, b.fleet));
  return { needs: needs.filter(({ key }) => !hidden.has(key)), shown: records };
}

// The first line of prose in a message, as plain text: what a folded entry
// shows. Code blocks are skipped; headings, list marks, quotes, emphasis,
// inline code and links lose their markdown.
export function firstLine(text) {
  if (typeof text !== 'string') return '';
  let code = false;
  for (const raw of text.split('\n')) {
    if (/^\s*```/.test(raw)) {
      code = !code;
      continue;
    }
    if (code || !raw.trim()) continue;
    return raw
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|`)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return '';
}
