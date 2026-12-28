import { blockedWorkers, isAgent } from './format.js';
import { spinnerOf } from './working.js';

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

// The question an agent has open for the user, or null. An agent working
// again has most likely had its question answered; the overlord gets several
// messages at once, so its question stays while it works.
export function questionOf(fleet, agent, dismissed = new Set()) {
  if (agent.state === 'blocked' || agent.state === 'error') return null;
  if (agent.state === 'working' && !fleet.overlord) return null;
  if (dismissed.has(questionKey(agent))) return null;
  return openQuestion(agent.reply?.text);
}

// Whether a reply is only progress, as the board's model read it (`kind`,
// needless.mjs): 'settled' also confirms that an earlier request is dealt with.
const isProgress = (reply) => reply?.kind === 'nothing' || reply?.kind === 'settled';

// Whether an agent's new answer is only progress, or is still being read: it
// isn't listed for that moment, so it can't flash by. An answer whose snooze
// just ended shows whatever it says: the user asked to see it then.
const isNeedless = (agent) => !agent.snooze_ended && (isProgress(agent.reply) || agent.reply?.kind === 'checking');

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
  if (agent.scheduled && !agent.snooze_ended) return null;
  const question = questionOf(fleet, agent, dismissed);
  if (question) return { why: 'question', text: agent.reply.text, question };
  // The overlord answering only notes that agents exited (the user closing
  // fleets it started) has nothing new for the user.
  if (fleet.overlord && agent.reply?.quiet) return null;
  if (agent.state !== 'working' && (agent.unseen || agent.snooze_ended) && !dismissed.has(questionKey(agent))) {
    if (hideNeedless && isNeedless(agent)) {
      const { pending } = agent.reply;
      if (!pending || !stillWaits(pending, agent.reply)) return null;
      const key = questionKey({ ...agent, reply: pending });
      if (dismissed.has(key)) return null;
      const asked = openQuestion(pending.text);
      return { why: asked ? 'question' : 'answer', text: pending.text, question: asked ?? undefined, at: pending.at, key, asks: pending.asks };
    }
    return { why: 'answer', text: agent.reply?.text ?? agent.latest ?? null };
  }
  return null;
}

// Marks an entry the user just sent a reply from: the agent as it was then.
// Once it does anything new (starts work on the reply, answers, fails again),
// the key no longer matches and the agent can be listed again.
export const repliedKey = (agent) => `${agent.address}|${agent.state}|${agent.turn}|${agent.since_ms}|${agent.reply?.at}`;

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

// Focus goes through Needs you first, then gives each fleet that has stopped
// a turn of its own. Use the standing of all fleets, even with AI status off.
function idleEntry(fleet, agent) {
  return { fleet, agent, why: 'idle', text: agent.reply?.text ?? agent.latest ?? null, key: `${questionKey(agent)}@idle` };
}

export function focusRound(needs, fleets, replied = new Set(), jobs = []) {
  const listed = new Set(needs.map(({ fleet }) => fleet.id));
  const scheduled = new Set(jobs.filter((job) => job.state === 'on' && job.next != null).map((job) => job.chat.address));
  const idle = [...fleets].sort(byUrgency).flatMap((fleet) => {
    if (fleet.overlord || fleet.snooze || fleet.suspended || listed.has(fleet.id)) return [];
    if (fleet.agents.some((agent) => scheduled.has(agent.address) || replied.has(repliedKey(agent)) || agent.reply?.kind === 'checking')) return [];
    if (spinnerOf(fleet, listed, fleets)) return [];
    const agent = fleet.agents.filter(isAgent).sort((a, b) => (b.reply?.at ?? 0) - (a.reply?.at ?? 0))[0];
    return agent ? [idleEntry(fleet, agent)] : [];
  });
  return [...needs, ...idle];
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
      if (!parts || agent.snooze_ended) return agent;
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
        const times = [...dismissed].filter((key) => key.startsWith(mine)).map((key) => Number(key.slice(mine.length))).filter(Number.isFinite);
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
  if (why === 'added') return false;
  if (why !== 'answer') return true;
  return asks ?? !(agent.reply?.kind === 'news' || isProgress(agent.reply));
}

// Entries "Got it" takes off "Needs you": answers, questions and fleets the
// user added. Blocked and failed ones leave when the agent moves on.
export const canGotIt = (why) => why === 'question' || why === 'answer' || why === 'added';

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
export function keepShown(live, shown, fleets, handled = new Set(), { hideNeedless = false } = {}) {
  const leads = new Map();
  for (const fleet of fleets) for (const agent of fleet.agents) leads.set(agent.address, { fleet, agent });
  const needs = live.map((need) => ({ ...need, key: need.key ?? questionKey(need.agent) }));
  const listed = new Set(needs.map((need) => need.agent.address));
  const records = needs
    .filter((need) => need.why === 'answer' || need.why === 'question')
    .map(({ agent, why, text, question, key, at, asks }) => ({
      address: agent.address, why, text, question, key, turn: agent.turn ?? 0,
      at: at ?? agent.reply?.at ?? agent.since_ms ?? null,
      asks: asks ?? (why === 'question' || agent.reply?.kind === 'ask'),
      ...(agent.snooze_ended && { woken: true }),
    }));
  for (const record of shown) {
    if (listed.has(record.address) || handled.has(record.key)) continue;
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
    if (!found.fleet.snooze) needs.push({ fleet: found.fleet, agent: found.agent, why: record.why, text, question: record.question, key: record.key, at: record.at, asks: record.asks, kept: true });
  }
  needs.sort((a, b) => byUrgency(a.fleet, b.fleet));
  return { needs, shown: records };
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

// What an entry waits on the user with. Something new from its agent (an
// answer, or another prompt or failure) changes it.
export const waitingKey = ({ agent, why, key }) => [agent.address, why, key, why === 'blocked' || why === 'error' ? agent.since_ms : ''].join('|');

// The order focus mode goes through "Needs you": entries the user hasn't
// skipped, in the list's order, then the skipped ones, the one skipped longest
// ago first. 'Skip for now' moves an entry to the end
// of `skipped`, so skipping again and again goes round them all. `skipped` has
// what each entry waited with (waitingKey), not its agent, so a skip never
// covers something newer from that agent.
function focusOrder(needs, skipped) {
  const rank = (need) => skipped.indexOf(waitingKey(need));
  return [...needs.filter((need) => rank(need) < 0), ...needs.filter((need) => rank(need) >= 0).sort((a, b) => rank(a) - rank(b))];
}

// The entry focus mode is on, urgent fleets aside (focusEntry): the one it's
// showing (`current`, an address) while that still needs the user, so a new
// arrival doesn't pull it away mid-reply; else the first in focusOrder. Null
// when nothing needs the user.
export function focusOn(needs, current, skipped) {
  return needs.find((need) => need.agent.address === current) ?? focusOrder(needs, skipped)[0] ?? null;
}

// The entry focus mode shows, and the one an urgent fleet took its place from,
// if any. A fleet the user marked urgent doesn't wait for its turn: once its
// agent is ready for the user, its entry takes over from any other, even one
// the user stays with (`pinned`, from stayingWith). Only another urgent entry
// already showing (`shown`, an address) is finished first. `current` stays
// where the user was, so dealing with the urgent entry goes back there. An
// entry that took over (`tookOver`) stays until then even if the user takes the
// mark off meanwhile: that only lets another urgent one take over from it.
// `skippedUrgent` has the urgent entries the user skipped: each takes over
// again once the user has dealt with another entry (afterDealt), or with
// something new. `awaited` (from awaitingAnswer) is the agent the user just
// wrote to: focus stays where it is while that's there, as if its entry still
// needed them, but never goes to it from another entry.
export function focusEntry(needs, { current, shown, tookOver, skipped, skippedUrgent }, pinned = null, awaited = null) {
  const at = (address) => (awaited?.agent.address === address ? awaited : needs.find((need) => need.agent.address === address) ?? null);
  const was = pinned ?? at(current);
  const urgent = needs.filter((need) => need.why !== 'idle' && need.fleet.urgent && !skippedUrgent.includes(waitingKey(need)));
  const onPage = (n) => n.agent.address === shown;
  const takeover = tookOver ? at(shown) : null;
  const need = takeover && (takeover.why === 'idle' || takeover.why === 'editing')
    ? takeover
    : urgent.find(onPage) ?? urgent.find((n) => n.agent.state !== 'working') ?? takeover;
  if (!need) return { need: was ?? focusOn(needs, current, skipped), interrupted: null };
  return { need, interrupted: was && was.agent.address !== need.agent.address ? was : null };
}

// Focus mode's place when it opens.
export const START = { current: null, shown: null, tookOver: false, skipped: [], skippedUrgent: [] };

// Focus mode's place once it shows `need` (null for nothing), from focusEntry.
export function afterShowing(place, need, interrupted) {
  const shown = need?.agent.address ?? null;
  const tookOver = Boolean(interrupted);
  const current = tookOver ? place.current : shown;
  const same = place.shown === shown && place.current === current && place.tookOver === tookOver;
  return same ? place : { ...place, shown, current, tookOver };
}

// Focus mode's place once the user presses Skip for now on `need`: it goes to
// the end of the line. Focus goes back to the entry it interrupted, if any.
export function afterSkip(place, need, interrupted) {
  const skip = waitingKey(need);
  return {
    ...place,
    current: interrupted ? place.current : null,
    tookOver: false,
    skipped: [...place.skipped.filter((key) => key !== skip), skip],
    skippedUrgent: need.fleet.urgent && need.why !== 'idle' ? [...place.skippedUrgent, skip] : place.skippedUrgent,
  };
}

const needsAttention = ({ why }) => canGotIt(why) || why === 'blocked' || why === 'error';

// Count a Needs you entry when it leaves that list. Release skipped urgent
// fleets only when the card is gone too, including any wait, pin or draft.
export function focusCompletion(open, round, here, finishing) {
  const active = new Set(round.filter(needsAttention).map((n) => n.agent.address));
  const completed = open.filter((old) => needsAttention(old) && !active.has(old.agent.address));
  const pending = new Map(finishing);
  for (const old of completed) pending.set(old.agent.address, old.fleet.id);
  for (const address of active) pending.delete(address);
  const left = [];
  for (const [address, id] of pending) {
    // An idle card can move to another lead in the fleet, then wait for
    // that lead's reply when the user messages it.
    if (here.some((n) => n.agent.address === address || (!needsAttention(n) && n.fleet.id === id))) continue;
    left.push(address);
    pending.delete(address);
  }
  return { completed, left, finishing: pending };
}

// The skips (waitingKey) whose entries are still on "Needs you".
function stillWaiting(skips, needs) {
  const keys = new Set(needs.map(waitingKey));
  return (skips ?? []).filter((key) => keys.has(key));
}

// Focus mode's place once the entries of these agents (addresses) are dealt
// with, which ends the skips of entries no longer in `needs`. The urgent
// entries the user skipped are ready to take over again: skipping one only
// lets the user finish something else first. `needs` is what's left; the place
// is already on the entry that comes next, so an urgent one that returns
// doesn't count as interrupting an entry the user never saw.
export function afterDealt(place, addresses, needs, pinned = null, awaited = null) {
  const gone = (address) => (addresses.includes(address) ? null : address);
  const next = { ...place, current: gone(place.current), shown: gone(place.shown), skipped: stillWaiting(place.skipped, needs), skippedUrgent: [] };
  const { need, interrupted } = focusEntry(needs, next, pinned, awaited);
  return afterShowing(next, need, interrupted);
}

// Keep a fleet on the page after Got it even if its idle card belongs to a
// different lead. The same applies to the card an urgent fleet interrupted.
// A pin, a reply wait, or an editor with a draft stays with its own agent.
export function followIdle(place, open, round, ...held) {
  const follow = (address) => {
    if (!address || held.some((n) => n?.agent.address === address) || round.some((n) => n.agent.address === address)) return address;
    const previous = open.find((n) => n.agent.address === address);
    const idle = previous && round.find((n) => n.why === 'idle' && n.fleet.id === previous.fleet.id);
    return idle?.agent.address ?? address;
  };
  const current = follow(place.current);
  const shown = follow(place.shown);
  return current === place.current && shown === place.shown ? place : { ...place, current, shown };
}

// Focus mode's place when it opens again with the skips it had (`kept`), after
// a reload or a visit to another page: at the highest entry not skipped. A
// skip whose entry has left "Needs you" since is over.
export function reopened(kept, needs) {
  return { ...START, skipped: stillWaiting(kept?.skipped, needs), skippedUrgent: stillWaiting(kept?.skippedUrgent, needs) };
}

// The fleets that moved ahead of another one between two orders of fleet ids.
// Fleets that opened or closed in between don't count as a move.
export function raisedFleets(before, after) {
  const was = new Map(before.map((id, i) => [id, i]));
  const both = after.filter((id) => was.has(id));
  return new Set(both.filter((id, i) => both.slice(i + 1).some((behind) => was.get(behind) < was.get(id))));
}

// The fleets the user moved up themselves, between two orders of fleet ids:
// not those that are only higher because another one moved down past them.
// The fleet out of order with the most others is taken as the one that moved,
// until the rest are in order; of two that swapped, the one now higher.
export function movedUp(before, after) {
  const was = new Map(before.map((id, i) => [id, i]));
  let rest = after.filter((id) => was.has(id));
  const up = new Set();
  for (;;) {
    const passed = rest.map((id, i) => rest.filter((other, j) => (j - i) * (was.get(other) - was.get(id)) < 0).length);
    const most = Math.max(0, ...passed);
    if (!most) return up;
    const at = passed.indexOf(most);
    const id = rest[at];
    if (rest.some((other, j) => j > at && was.get(other) < was.get(id))) up.add(id);
    rest = rest.filter((other) => other !== id);
  }
}

// Focus mode's place ({ current, skipped }) once the fleets go from one order
// of ids (`before`) to another. A new order is a new priority, unlike a new
// arrival: a fleet the user moved up is no longer skipped, and if one that
// needs the user is now above the entry shown, focus mode lets go of that
// entry and picks again, also when it only waits there for an answer
// (`awaited`). The other skipped ones stay skipped.
export function afterReorder(place, needs, fleets, before, awaited = null) {
  const { current, skipped } = place;
  const order = fleets.map((f) => f.id);
  const addresses = (ids) => new Set(fleets.filter((f) => ids.has(f.id)).flatMap((f) => [...f.agents, ...(f.worker_rows ?? [])].map((a) => a.address)));
  const up = addresses(raisedFleets(before, order));
  const movedAgents = addresses(movedUp(before, order));
  const moved = new Set(needs.filter((need) => movedAgents.has(need.agent.address)).map(waitingKey));
  const shown = (awaited?.agent.address === current ? awaited : needs.find((need) => need.agent.address === current));
  const passed = shown && needs.some((need) => (need.why !== 'idle' || shown.why === 'idle') && up.has(need.agent.address) && need.fleet.priority < shown.fleet.priority);
  return { ...place, current: passed ? null : current, skipped: skipped.filter((key) => !moved.has(key)) };
}

// The entry focus mode shows while the user stays with one agent (`stay`, an
// address): its "Needs you" entry while it has one, else the agent as it is
// now (why 'stay'), so a reply or "Got it" doesn't move focus on. Null when
// that agent is gone or snoozed: focus goes back to the round.
export function stayingWith(needs, fleets, stay) {
  if (!stay) return null;
  const listed = needs.find((need) => need.agent.address === stay);
  if (listed) return listed;
  for (const fleet of fleets) {
    if (fleet.snooze || fleet.suspended) continue;
    const lead = fleet.agents.find((a) => a.address === stay);
    if (lead && isAgent(lead) && needs.some((n) => n.why === 'idle' && n.fleet.id === fleet.id)) return idleEntry(fleet, lead);
    const agent = lead ?? fleet.worker_rows?.find((a) => a.address === stay);
    if (agent) return { fleet, agent, why: 'stay', text: agent.reply?.text ?? agent.latest ?? null, question: null, key: `${stay}@stay` };
  }
  return null;
}

// How long focus mode waits for an answer to a message sent there before it
// goes to the next entry.
export const ANSWER_WAIT_MS = 30_000;

// The entry focus mode shows while it waits for an agent (an address) to
// answer the message the user just sent it: the agent as it is now (why
// 'sent'). Null once something from it is on "Needs you" again, which is the
// answer focus mode waits for and keeps it there as any entry does, or once
// that agent is gone.
export function awaitingAnswer(needs, fleets, address) {
  const entry = stayingWith(needs.filter((need) => need.why !== 'idle'), fleets, address);
  return entry?.why === 'stay' ? { ...entry, why: 'sent' } : null;
}

// A new answer that is only progress ends the wait as an idle card once
// everything in its fleet has stopped and the answer has been read.
export function idleAfterAnswer(round, awaited, replyAt) {
  if (!awaited || !isProgress(awaited.agent.reply) || !(awaited.agent.reply.at > (replyAt ?? -Infinity))) return null;
  return round.find((need) => need.why === 'idle' && need.fleet.id === awaited.fleet.id) ?? null;
}

// When that wait ends (ms): at `until`, or null for not yet, however late it
// is, while the user is writing to the agent again, or while its answer is
// still being read, since whether it needs them isn't known until then.
export function waitEnds({ until, writing }, { agent }) {
  const reading = agent.state !== 'working' && agent.reply?.kind === 'checking';
  return writing || reading ? null : until;
}
