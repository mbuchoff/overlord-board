import { isAgent } from './format.js';
import { canGotIt, questionKey } from './question.js';

// What an entry waits on the user with. Something new from its agent (an
// answer, or another prompt or failure) changes it.
const entryKey = ({ agent, why, key }) => {
  const parts = [agent.address, why, key, why === 'blocked' || why === 'error' ? agent.since_ms : ''];
  if (why === 'blocked' && agent.prompt?.signature) parts.push(agent.prompt.signature);
  return parts.join('|');
};
export const waitingKey = (need) => entryKey(need.why === 'woken' ? { ...need, why: 'answer' } : need);

// Urgent news can interrupt an open card. The initial card follows list order,
// and a fleet already showing as urgent finishes its turn before another takes over.
export function focusEntry(needs, { current, shown, tookOver, skipped, skippedUrgent }, pinned = null, awaited = null) {
  const available = needs.filter((need) => {
    const key = waitingKey(need);
    return !skipped.includes(key) || (need.fleet.urgent && !skippedUrgent.includes(key));
  });
  const urgent = available.filter((need) => need.fleet.urgent && interruptsFocus(need));
  const at = (address) => awaited?.agent.address === address ? awaited : available.find((need) => need.agent.address === address);
  const was = pinned ?? at(current);
  const showing = at(shown);
  // With no surviving selection there is nothing to interrupt. Start at
  // the first eligible card, including urgent Nothing running reminders.
  if (!showing && !was) return { need: available[0] ?? null, interrupted: null };
  if (!shown && !current) return { need: was ?? available[0] ?? null, interrupted: null };

  const takeover = tookOver ? showing : null;
  const quiet = showing && (showing.why === 'idle' || showing.why === 'editing');
  const finishing = showing && quiet && (showing.fleet.urgent || takeover);
  const need = finishing ? showing : urgent.find((entry) => entry === showing)
    ?? urgent.find((entry) => entry.agent.state !== 'working') ?? takeover;
  if (!need) return { need: was ?? available[0] ?? null, interrupted: null };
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
    shown: interrupted ? place.shown : null,
    tookOver: false,
    skipped: [...place.skipped.filter((key) => key !== skip), skip],
    skippedUrgent: need.fleet.urgent ? [...new Set([...place.skippedUrgent, skip])] : place.skippedUrgent,
  };
}

const interruptsFocus = ({ why }) => ['answer', 'question', 'woken', 'blocked', 'error'].includes(why);
const needsAttention = (need) => canGotIt(need.why) || interruptsFocus(need);

// Release skipped urgent fleets once a completed Needs you card leaves
// Focus, including any wait, pin or draft that kept the card open.
export function focusCompletion(open, round, here, finishing, handled = []) {
  const active = new Set(round.filter(needsAttention).map((n) => n.agent.address));
  const completed = open.filter((old) => needsAttention(old) && !active.has(old.agent.address));
  const pending = new Map(finishing);
  for (const old of completed) pending.set(old.agent.address, old.fleet.id);
  for (const address of active) pending.delete(address);
  const left = [];
  for (const { id, afterCard } of handled) {
    if (afterCard) pending.set(`fleet:${id}`, id);
    else left.push(`fleet:${id}`);
  }
  for (const [address, id] of pending) {
    // An idle card can move to another lead in the fleet, then wait for
    // that lead's reply when the user messages it.
    if (here.some((n) => n.agent.address === address || (n.fleet.id === id && (address === `fleet:${id}` || !needsAttention(n))))) continue;
    left.push(address);
    pending.delete(address);
  }
  return { left, finishing: pending };
}

// The skips (waitingKey) whose entries are still on "Needs you".
function stillWaiting(skips, needs, fleets = []) {
  const keys = new Set(needs.map(waitingKey));
  // A progress check temporarily takes an entry out of Needs you.
  for (const { agents } of fleets) {
    for (const agent of agents) {
      if (agent.reply?.kind !== 'checking') continue;
      const key = questionKey(agent);
      for (const why of ['answer', 'question']) keys.add(waitingKey({ agent, key, why }));
      keys.add(waitingKey({ agent, key: `${key}@idle`, why: 'idle' }));
    }
  }
  const legacyKeys = new Map(needs
    .filter(({ agent, why }) => why === 'blocked' && agent.prompt?.signature)
    .map((need) => [waitingKey({ ...need, agent: { ...need.agent, prompt: null } }), waitingKey(need)]));
  for (const need of needs) {
    if (need.why === 'woken' || need.why === 'answer') {
      legacyKeys.set(entryKey({ ...need, why: 'woken' }), waitingKey(need));
    }
  }
  return (skips ?? []).map((key) => legacyKeys.get(key) ?? key).filter((key) => keys.has(key));
}

// Focus mode's place once the entries of these agents (addresses) are dealt
// with, which ends the skips of entries no longer in `needs`. The urgent
// entries the user skipped are ready to take over again: skipping one only
// lets the user finish something else first. `needs` is what's left; the place
// is already on the entry that comes next, so an urgent one that returns
// doesn't count as interrupting an entry the user never saw.
function releaseSkips(place, addresses, needs, fleets) {
  const gone = (address) => addresses.includes(address) ? null : address;
  return { ...place, current: gone(place.current), shown: gone(place.shown),
    skipped: stillWaiting(place.skipped, needs, fleets), skippedUrgent: [] };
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

// Focus mode's place after a reload, with the skips it had (`kept`): at the
// highest entry not skipped. A skip whose entry has left "Needs you" since is
// over.
export function reopened(kept, needs, fleets) {
  const skipped = stillWaiting(kept?.skipped, needs, fleets);
  const urgent = stillWaiting(kept?.skippedUrgent, needs, fleets);
  // The old round only stored quiet skips in the ordinary array.
  const skippedUrgent = kept?.version === 1 ? urgent : [...new Set([...urgent, ...skipped.filter((key) => key.includes('|idle|'))])];
  return { ...START, skipped, skippedUrgent };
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
  const passed = shown && needs.some((need) => up.has(need.agent.address) && need.fleet.priority < shown.fleet.priority);
  return { ...place, current: passed ? null : current, shown: passed ? null : place.shown,
    skipped: skipped.filter((key) => !moved.has(key)), skippedUrgent: (place.skippedUrgent ?? []).filter((key) => !moved.has(key)) };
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
    const idle = needs.find((need) => need.why === 'idle' && need.fleet.id === fleet.id);
    if (lead && isAgent(lead) && idle) return { ...idle, agent: lead, text: lead.reply?.text ?? lead.latest ?? null, key: `${questionKey(lead)}@idle` };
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

// Show one other card before offering the fleet that just received a message
// again. A skipped card is still skipped, and the list keeps its priority order.
export function afterWait(place, needs, sent, pinned = null) {
  const others = needs.filter((need) => need.fleet.id !== sent.fleet.id);
  const pin = pinned?.fleet.id === sent.fleet.id ? null : pinned;
  const { need } = focusEntry(others, { ...place, tookOver: false }, pin);
  const next = { ...place, current: null, shown: null, tookOver: false };
  return need ? afterShowing(next, need, null) : next;
}

// When that wait ends (ms): at `until`, or null for not yet, however late it
// is, while the user is writing to the agent again, or while its answer is
// still being read, since whether it needs them isn't known until then.
export function waitEnds({ until, writing }, { agent }) {
  const reading = agent.state !== 'working' && agent.reply?.kind === 'checking';
  return writing || reading ? null : until;
}

// React supplies the previous frame and the user's actions. Selection, the
// action preview, and releasing completed cards all use the same transitions.
export function focusFrame({ place, round, fleets, stay, wait, writingAt, open, finishing, handled,
  seenOrder, savedSkips, allSkipped, recovering }) {
  const awaited = wait ? awaitingAnswer(round, fleets, wait.address) : null;
  const order = fleets.map((fleet) => fleet.id);
  if (savedSkips !== undefined) place = reopened(savedSkips, round, fleets);
  else if (seenOrder && order.join(' ') !== seenOrder.join(' ')) place = afterReorder(place, round, fleets, seenOrder, awaited);

  const pinned = stayingWith(round, fleets, stay);
  const previous = open[0];
  const previousAddress = previous?.agent.address;
  const formerIdle = previous?.why === 'idle' || previous?.why === 'editing';
  const goneIdle = formerIdle && !round.some((entry) => entry.agent.address === previousAddress)
    ? stayingWith([], fleets, previousAddress)
    : null;
  const draft = goneIdle && writingAt === previousAddress && (place.tookOver ? place.shown : place.current) === previousAddress
    ? { ...goneIdle, why: 'editing' }
    : null;
  const movingOn = wait?.over && awaited && previousAddress === wait.address;
  const held = (wait?.over ? null : awaited) ?? draft;
  const followed = followIdle(place, open, round, pinned, held);
  const nextPlace = movingOn ? afterWait(followed, round, awaited, pinned) : followed;
  const provisional = focusEntry(round, nextPlace, pinned, held);
  const completion = focusCompletion(open, round, [provisional.need, provisional.interrupted].filter(Boolean), finishing, handled);
  const released = completion.left.length ? releaseSkips(nextPlace, completion.left, round, fleets) : nextPlace;
  const { need, interrupted } = released === nextPlace ? provisional : focusEntry(round, released, pinned, held);
  const here = [need, interrupted].filter(Boolean);
  const settled = afterShowing(released, need, interrupted);
  const address = need?.agent.address ?? null;
  const waitsHere = need?.why === 'sent';
  const idleInFleet = need && round.find((entry) => entry.why === 'idle' && entry.fleet.id === need.fleet.id);
  const afterMovingOn = need && (waitsHere
    ? afterWait(settled, round, need, pinned)
    : need.why === 'stay' || need.why === 'editing' ? { ...settled, current: null, shown: null, tookOver: false }
      : afterSkip(settled, (need.why === 'idle' && idleInFleet) || need, interrupted));
  const next = interrupted && focusEntry(round, afterMovingOn, pinned, waitsHere ? null : held).need;
  const settledAction = handled?.some(({ id }) => id === previous?.fleet.id);
  const replacedQuiet = formerIdle && !round.some((entry) => entry.agent.address === previousAddress) && !settledAction;
  const cameUp = Boolean(interrupted || ((movingOn || replacedQuiet) && address !== previousAddress) ||
    (need && allSkipped) || (recovering === address && address !== previousAddress));
  return {
    place: settled, order, need, interrupted, pinned, awaited, waitsHere, afterMovingOn, idleInFleet,
    next, cameUp, here, finishing: completion.finishing,
  };
}
