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

// The program or background task named by the fleet's status still exists.
export function ownDependency(fleet) {
  const by = fleet.standing?.by;
  return by && everyone(fleet).find((agent) => agent.address === by && (agent.state === 'live' || agent.background));
}

// What a fleet waits for that goes on without the user, as { address, name }, or
// null. A person or a time alone does not keep a dependent fleet's spinner going.
export function waitsFor(fleet, fleets = [], waiting = new Set()) {
  return fleet.standing?.state === 'waiting' ? stillRuns(fleet, fleets, waiting, []) : null;
}

function stillRuns(fleet, fleets, waiting, waiters) {
  const by = fleet.standing?.by;
  if (!by) return null;
  const runs = ownDependency(fleet);
  if (runs) return { address: runs.address, name: runs.name };
  const chain = [...waiters, fleet.id];
  const other = fleets.find((f) => f.id === by && !chain.includes(f.id));
  return other && goesOn(other, fleets, waiting, chain) ? { address: null, name: fleetName(other) } : null;
}

function goesOn(fleet, fleets, waiting, chain) {
  if (fleet.suspended) return false;
  if (everyone(fleet).some((agent) => agent.state === 'working' || agent.background)) return true;
  if (waiting.has(fleet.id) || fleet.agents.some(isStuck)) return false;
  return Boolean(stillRuns(fleet, fleets, waiting, chain));
}
