// What the Overlord Board page may ask the server to do: snooze, wake, move
// and mark urgent the user's fleets, and send a fleet's lead a message. Each request
// becomes overlord.sh or hc arguments.

import { LEVELS } from './effort.mjs';

const SPAN = /^\d{1,4}[mhd]$/;
const LOCAL = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?$/;
// Room for a pasted log or command output; hc send passes it as one argument.
const MAX_MESSAGE = 100_000;
// Only an agent gets messages from the page: a shell would run them as commands.
const AGENTS = new Set(['claude-code', 'codex']);

// Only the board's own page may ask: another site open in the same browser
// can send requests to this Mac, but its Origin header gives it away.
export function fromBoardPage(origin, port) {
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

// The fleet on the board that the lead at this address leads.
function fleetLedBy(address, board) {
  const fleet = (board?.fleets ?? []).find((f) => f.agents.some((a) => a.address === address));
  if (!fleet) throw new Error("That's not one of your fleets, or it has ended.");
  return fleet;
}

// The fleet holding the agent at this address, a lead or a worker, and the agent.
function memberOf(address, board) {
  for (const fleet of board?.fleets ?? []) {
    const agent = [...fleet.agents, ...(fleet.worker_rows ?? [])].find((a) => a.address === address);
    if (agent) return { fleet, agent };
  }
  throw new Error("That's not one of your fleets, or it has ended.");
}

// The overlord.sh arguments for a request from the page, given the board's
// latest snapshot. Throws, with a message for the page, when it may not act.
export function actionArgs(action, body, board) {
  if (action === 'resume') {
    const fleet = (board?.suspended ?? []).find((f) => f.id === body?.id);
    if (!fleet) throw new Error("That fleet isn't suspended, or it has already resumed.");
    return [action, fleet.id];
  }
  // A closed fleet reopens at the top.
  if (action === 'reopen') {
    const fleet = (board?.closed ?? []).find((f) => f.id === body?.id);
    if (!fleet) throw new Error("That fleet isn't in Recently closed, or it has already reopened.");
    return ['reopen', fleet.id, '--at', '1'];
  }
  if (action === 'forget') {
    const fleet = [...(board?.suspended ?? []), ...(board?.closed ?? [])].find((f) => f.id === body?.id);
    if (!fleet) throw new Error("That fleet isn't suspended or recently closed, or it has already reopened.");
    return [action, fleet.id];
  }
  const address = body?.address;
  const fleet = fleetLedBy(address, board);
  if (fleet.overlord) throw new Error("That's the overlord's own fleet: it stays first, and awake.");
  // overlord.sh keeps a snoozed fleet's wake time, from the tab name as it is now.
  if (action === 'rename') {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw new Error('Give it a name.');
    if (name.length > 80) throw new Error('Keep its name to 80 characters.');
    if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error('Keep its name on one line.');
    if (name.startsWith('...')) throw new Error('A name can\'t start with "...": that marks a snoozed fleet.');
    return ['rename', address, name];
  }
  if (action === 'wake') {
    if (!fleet.snooze) throw new Error(`"${fleet.name}" isn't snoozed.`);
    return ['wake', address];
  }
  if (action === 'snooze') {
    // "Close it while snoozed" suspends the fleet instead: it closes now and
    // resumes on the same conversations when it wakes.
    const verb = body.suspend === true ? 'suspend' : 'snooze';
    if (body.indefinitely === true) return verb === 'suspend' ? [verb, address] : [verb, address, '--indefinitely'];
    if (typeof body.for === 'string' && SPAN.test(body.for)) return [verb, address, '--for', body.for];
    if (typeof body.until === 'string' && LOCAL.test(body.until)) {
      return [verb, address, '--until', body.until.replace('T', ' ')];
    }
    throw new Error('Choose when to wake it.');
  }
  if (action === 'place') {
    const last = board.fleets.filter((f) => !f.overlord).length;
    if (!Number.isInteger(body.at) || body.at < 1 || body.at > last) {
      throw new Error(`Move it to a priority from 1 to ${last}.`);
    }
    return ['place', address, '--at', String(body.at)];
  }
  if (action === 'urgent') {
    if (typeof body.urgent !== 'boolean') throw new Error('Say whether the fleet is urgent or not.');
    return ['urgent', address, ...(body.urgent ? [] : ['--off'])];
  }
  throw new Error(`Unknown action "${action}".`);
}

// The hc arguments that type the user's message from the page into an agent
// in a fleet: the lead or worker at body.address, or the overlord when it
// names none. The overlord's copy is marked, so it knows the user is on the
// page; any other agent gets the user's words as written, as if typed in its tab.
export function messageArgs(body, board) {
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) throw new Error('Write a message first.');
  if (text.length > MAX_MESSAGE) throw new Error("That message is over 100,000 characters: save it to a file and send the file's path instead.");
  if (body.address != null) {
    const { fleet, agent } = memberOf(body.address, board);
    if (!AGENTS.has(agent.app)) throw new Error("That one isn't Claude or Codex: type in its tab instead.");
    const overlord = fleet.overlord && fleet.agents.includes(agent);
    // '--': a message starting with '-' (a list) is the message, not an option.
    return ['send', body.address, '--', overlord ? `[Overlord Board] ${text}` : text];
  }
  const own = (board?.fleets ?? []).find((f) => f.overlord);
  if (!own?.agents[0]) throw new Error("The overlord isn't on the board right now.");
  return ['send', own.agents[0].address, '--', `[Overlord Board] ${text}`];
}

// The hc arguments that change a Claude agent's effort from the page, typing
// /effort in its tab as the user would. While it works, Claude Code takes it
// at once, for its next turn on, without interrupting it; typed while it waits
// on a question, it would answer the question.
export function effortArgs(body, board) {
  if (!LEVELS.includes(body?.level)) throw new Error(`Pick one of ${LEVELS.join(', ')}.`);
  const { agent } = memberOf(body.address, board);
  if (agent.app !== 'claude-code') throw new Error('Only Claude agents have an effort to change here.');
  if (agent.state === 'blocked') throw new Error("It's waiting on a question in its tab. Answer it there first.");
  return ['send', agent.address, `/effort ${body.level}`];
}

// The chat a scheduled job from the page runs in, before it's looked up: a
// new one, or a branch of, or the same as, the chat of a fleet's lead.
export function jobChat(body, board) {
  if (body?.chat === 'new') return { how: 'new' };
  if (body?.chat !== 'branch' && body?.chat !== 'same') throw new Error('Choose which chat it runs in.');
  const fleet = fleetLedBy(body.address, board);
  if (fleet.overlord) throw new Error("That's the overlord's own chat: ask it to set up the job instead.");
  const agent = fleet.agents.find((a) => a.address === body.address);
  if (!AGENTS.has(agent.app) || agent.address.includes('/')) throw new Error('Only Claude and Codex agents on this Mac can run a job.');
  return { how: body.chat, fleet, agent };
}

// Closing a fleet from the page takes it down as `overlord.sh retire` does,
// in two steps: the page shows the user the takedown plan, and the user's
// "Close it" ends only what was shown.

// The overlord.sh arguments for the takedown plan of the fleet the page wants closed.
export function closeArgs(body, board) {
  const fleet = fleetLedBy(body?.address, board);
  if (fleet.overlord) throw new Error("That's the overlord's own fleet: it stays open.");
  // A scheduled job's own chat may share a ticket's folder with the fleet
  // working on it, whose programs there aren't the job's to end.
  return ['retire', body.address, ...(fleet.jobs?.some((job) => job.own) ? ['--only-fleet'] : [])];
}

// What a takedown plan ends, as the page lists it back: terminals and containers.
export function closeItems(plan) {
  return [...plan.end.map((e) => e.address), ...(plan.containers ?? []).map((c) => `container:${c}`)].sort();
}

// The overlord.sh arguments that end what the page showed (body.expect),
// given the plan as it stands now. Nothing busy is ended from the page.
export function confirmClose(body, plan) {
  if (plan.busy.length) {
    throw new Error(`${plan.busy.join(', ')} ${plan.busy.length === 1 ? 'is' : 'are'} working or waiting on you. Stop it in its tab first, or ask the overlord.`);
  }
  const shown = Array.isArray(body?.expect) ? [...body.expect].sort() : null;
  if (JSON.stringify(shown) !== JSON.stringify(closeItems(plan))) {
    throw new Error('What it would end has changed since this box opened. Close the box and look again.');
  }
  return ['retire', body.address, '--yes'];
}

// The hc arguments for "Got it" on a lead: mark its latest answer seen, as
// Herdr does when the user opens its tab, so it stops showing as new.
export function seenArgs(body, board) {
  const fleet = fleetLedBy(body?.address, board);
  const lead = fleet.agents.find((a) => a.address === body.address);
  return ['label', body.address, `herdr.seen=${Number(lead.turn) || 0}`];
}
