import { fleetName, isStuck } from './format.js';

const everyone = (fleet) => [...fleet.agents, ...(fleet.worker_rows ?? [])];

// What a lead's row says under "Where it stands". `line` is where the whole
// fleet stands, as the board's model read it (standing.mjs), on the fleet's
// first row only. `from` is the agent whose message shows with it: the one the
// model picked, or this lead. A lead that asks the user something, is stuck or
// is suspended speaks for itself, and another lead's message stays in its own row.
export function rowStanding(fleet, agent, index, question) {
  const own = { line: null, from: agent };
  if (index !== 0 || !fleet.standing || question || fleet.suspended || isStuck(agent)) return own;
  const picked = (fleet.worker_rows ?? []).find((a) => a.address === fleet.standing.show && a.reply?.text);
  return { line: fleet.standing.line, from: picked ?? agent };
}

// The fleets as they are with the AI status off: each lead's row shows its own
// latest message, and only agents at work turn a spinner.
export const withoutStanding = (fleets) => fleets.map((fleet) => (fleet.standing ? { ...fleet, standing: null } : fleet));

// What a fleet waits for that goes on without the user, as { address, name }, or
// null: a program or background task, such as a build's watcher, only while it
// still runs, or another of the `fleets`, only while that one goes on itself.
export function waitsFor(fleet, fleets = []) {
  return fleet.standing?.state === 'waiting' ? stillRuns(fleet, fleets) : null;
}

// The same for a fleet in any state: one that also wants something from the
// user can have work running meanwhile. `waiters` are the fleets already
// waiting in this chain.
function stillRuns(fleet, fleets, waiters = []) {
  const by = fleet.standing?.by;
  if (!by) return null;
  const runs = everyone(fleet).find((a) => a.address === by && (a.state === 'live' || a.background));
  if (runs) return { address: runs.address, name: runs.name };
  const chain = [...waiters, fleet.id];
  const other = fleets.find((f) => f.id === by && !chain.includes(f.id));
  return other && goesOn(other, fleets, chain) ? { address: null, name: fleetName(other) } : null;
}

// Whether a fleet others wait for goes on: an agent in it works, or it waits
// for a person, a time or something that goes on itself. Being snoozed or on
// "Needs you" doesn't stop a fleet: only being stuck, over or unable to go on
// without the user does.
function goesOn(fleet, fleets, chain) {
  if (fleet.agents.some(isStuck)) return false;
  if (everyone(fleet).some((a) => a.state === 'working')) return true;
  return fleet.standing?.state === 'person' || Boolean(stillRuns(fleet, fleets, chain));
}
