// Which fleets and agents the page shows under its filters.
import { blockedWorkers } from './format.js';

// The states a fleet's lead counts under: its own, and "blocked" while a worker
// in its fleet is blocked on a prompt, since only leads have rows.
const statesOf = (fleet, agent) => new Set([agent.state, ...(blockedWorkers(fleet).length ? ['blocked'] : [])]);

// The states an agent reports, in the order the filter lists them, then
// "suspended", for the leads of a fleet that was closed to resume later. A
// state not listed here, such as a plain program's, is added after them.
export const STATE_ORDER = ['working', 'blocked', 'error', 'done', 'idle', 'suspended'];

// A suspended fleet, shown as a fleet whose leads are all "suspended". It has
// no tab, so no id: it can't be opened, dragged, snoozed or closed.
export function suspendedFleet(record) {
  return {
    id: null,
    key: `suspended:${record.id}`,
    suspended: record,
    priority: null,
    name: record.name,
    snooze: null,
    workers: 0,
    agents: record.leads.map((lead) => ({
      address: lead.address,
      app: lead.app,
      name: lead.name ?? null,
      folder: lead.cwd,
      session: lead.session,
      role: 'lead',
      state: 'suspended',
      since_ms: record.suspended_at,
    })),
  };
}

// The open fleets, then the suspended ones in their old priority order.
function allFleets({ fleets, suspended = [] }, filters) {
  const closed = filters.hideSnoozed ? [] : [...suspended].sort((a, b) => a.priority - b.priority).map(suspendedFleet);
  return [...(filters.hideSnoozed ? fleets.filter((f) => !f.snooze) : fleets), ...closed];
}

// The fleets and outside agents to show. Snoozed and suspended fleets go when
// hidden; with states picked, only leads in those states stay, and a fleet
// with none left goes. The overlord's own fleet always stays: its row holds
// the message box.
export function applyFilters(board, filters) {
  const picked = new Set(filters.states);
  const keep = (states) => picked.size === 0 || [...states].some((state) => picked.has(state));
  const shown = allFleets(board, filters)
    .map((f) => (f.overlord ? f : { ...f, leads: f.agents.length, agents: f.agents.filter((agent) => keep(statesOf(f, agent))) }))
    .filter((f) => f.agents.length);
  return { fleets: shown, elsewhere: board.elsewhere.filter((agent) => keep([agent.state])) };
}

// How many leads each state's filter would show, among those the snooze filter leaves.
export function stateCounts(board, filters) {
  const counts = new Map(STATE_ORDER.map((s) => [s, 0]));
  const leads = allFleets(board, filters)
    .filter((f) => !f.overlord)
    .flatMap((f) => f.agents.map((agent) => statesOf(f, agent)));
  const outside = board.elsewhere.map((agent) => [agent.state]);
  for (const states of [...leads, ...outside]) for (const state of states) counts.set(state, (counts.get(state) ?? 0) + 1);
  return [...counts];
}
