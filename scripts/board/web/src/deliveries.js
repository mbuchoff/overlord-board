// Delivery is complete before the lead necessarily starts. Keep that state
// and its deadline across board reloads, without storing a copy of the message.
const KEY = 'overlord-board.deliveries';

export function savedDeliveries(storage) {
  try {
    const items = JSON.parse(storage.getItem(KEY)) ?? [];
    return new Map(items.filter(([, delivery]) => Number.isFinite(delivery.until)));
  } catch {
    return new Map();
  }
}

export function saveDeliveries(storage, deliveries) {
  const confirmed = [];
  for (const [address, current] of deliveries) {
    const delivery = current.until === Infinity ? current.previous : current;
    if (!delivery || delivery.started) continue;
    const { marking, ...saved } = delivery;
    confirmed.push([address, saved]);
  }
  storage.setItem(KEY, JSON.stringify(confirmed));
}

export function beginDelivery(deliveries, address, delivery) {
  const last = deliveries.get(address);
  if (!last || last.started || last.until === Infinity) return new Map(deliveries).set(address, delivery);
  const { marking, ...previous } = last;
  return new Map(deliveries).set(address, { ...delivery, previous });
}

export function deliveryStatus(deliveries, leads, answering, now) {
  const replied = new Set();
  const stalled = new Set();
  const hidden = new Set(answering);
  let nextCheck = Infinity;
  for (const [address, delivery] of deliveries) {
    if ((delivery.until === Infinity || delivery.marking) && delivery.key != null) hidden.add(delivery.key);
    if (delivery.started || leads.get(address) !== delivery.state) continue;
    const deadline = delivery.previous?.until ?? delivery.until;
    if (deadline <= now) stalled.add(delivery.state);
    else {
      replied.add(delivery.state);
      if (delivery.key != null) hidden.add(delivery.key);
      nextCheck = Math.min(nextCheck, deadline);
    }
  }
  return { replied, stalled, hidden, nextCheck };
}

export function syncDeliveries(deliveries, leads) {
  let next = deliveries;
  for (const [address, delivery] of deliveries) {
    if (leads.get(address) === delivery.state || delivery.started) continue;
    if (next === deliveries) next = new Map(deliveries);
    if (delivery.until === Infinity || delivery.marking) {
      const { previous, ...current } = delivery;
      next.set(address, { ...current, started: true });
    }
    else next.delete(address);
  }
  return next;
}

export function settleDelivery(deliveries, address, id, until, marking = false) {
  const delivery = deliveries.get(address);
  if (delivery?.id !== id) return deliveries;
  const next = new Map(deliveries);
  const { previous, ...current } = delivery;
  if (until != null && (marking || !delivery.started)) next.set(address, { ...current, until, marking });
  else if (until == null && previous && !delivery.started) next.set(address, previous);
  else next.delete(address);
  return next;
}

// A pending timer woke at the right elapsed time, but the wall clock may have
// moved back. Re-arm against the same deadline when it has not arrived yet.
export function atDeadline(deadline, run, {
  now = Date.now, schedule = setTimeout, cancel = clearTimeout,
} = {}) {
  let timer;
  function check() {
    const time = now();
    if (time >= deadline) run(time);
    else timer = schedule(check, deadline - time);
  }
  timer = schedule(check, Math.max(0, deadline - now()));
  return () => cancel(timer);
}
