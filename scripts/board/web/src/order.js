// Moving fleets on the page. Priority 1 is the user's first fleet; the
// overlord's own fleet is 0 and never moves.

// The priority a fleet gets when dropped before or after another.
export function dropPriority(from, onto, where) {
  if (where === 'before') return from > onto ? onto : onto - 1;
  return from > onto ? onto + 1 : onto;
}

// Where a dragged fleet goes with the pointer at height `y`, anywhere on the
// page: the gap between fleets nearest it, so above them all is first and
// below them all is last. `fleets` are the movable fleets shown, in order,
// each with its top and bottom on the screen. A fleet goes to its gap past
// as few hidden (filtered out) fleets as it can: just before the fleet below
// when it moves up, just after the fleet above when it moves down. Returns
// that fleet, which side, and the priority it gets; null if it stays put.
export function dropTarget(fleets, id, y) {
  const from = fleets.findIndex((f) => f.id === id);
  if (from < 0) return null;
  const others = fleets.filter((f) => f.id !== id);
  const gap = others.filter((f) => (f.top + f.bottom) / 2 < y).length;
  if (gap === from) return null;
  const [onto, where] = gap < from ? [others[gap], 'before'] : [others[gap - 1], 'after'];
  return { id: onto.id, where, at: dropPriority(fleets[from].priority, onto.priority, where) };
}

// The fleets as they will be once the fleet with this id is at priority
// `at`, numbered again, for the page to show before the board confirms.
export function movedTo(fleets, id, at) {
  const own = fleets.filter((f) => f.overlord);
  const rest = fleets.filter((f) => !f.overlord);
  const moving = rest.find((f) => f.id === id);
  if (!moving) return fleets;
  const others = rest.filter((f) => f.id !== id);
  others.splice(at - 1, 0, moving);
  return [...own, ...others.map((f, i) => ({ ...f, priority: i + 1 }))];
}
