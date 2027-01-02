import { isStuck } from './format.js';
import { waitsFor } from './standing.js';

// The agents at work in a fleet that isn't waiting on the user, leads first. A worker counts
// too, since its lead shows as done while it waits for it. None when the fleet
// waits for the user to do something (`needsUser`) or a lead is stuck, even if something in it
// still works: the spinner says the user can leave it alone.
export function atWork(fleet, needsUser = false) {
  if (needsUser || fleet.suspended || fleet.agents.some(isStuck)) return [];
  return [...fleet.agents, ...(fleet.worker_rows ?? [])].filter((agent) => agent.state === 'working');
}

// What the spinner by a fleet's name in the Fleets table says, or null for no
// spinner: it turns while an agent works, and while they have all stopped until
// something that goes on by itself ends, such as a build or another fleet's
// work (waitsFor). `waiting` has the ids of the fleets that wait for the user
// to do something (waitsOnUser), and `fleets` are all of them.
export function spinnerOf(fleet, waiting = new Set(), fleets = []) {
  if (waiting.has(fleet.id) || fleet.suspended || fleet.agents.some(isStuck)) return null;
  const agents = atWork(fleet);
  if (agents.length) return `Working, not waiting on you: ${agents.map((a) => a.address).join(', ')}`;
  const waits = waitsFor(fleet, fleets, waiting);
  if (!waits) return null;
  return `${fleet.standing.line} (${[waits.address, waits.name].filter(Boolean).join(' ')})`;
}
