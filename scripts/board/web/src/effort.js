import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { post } from './format.js';

// The effort levels Claude Code has, lowest first (as LEVELS in effort.mjs).
export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

// The level a click on the effort button goes to: one up, and from the top (or
// from a level not known yet) the lowest.
export const nextLevel = (level) => LEVELS[(LEVELS.indexOf(level) + 1) % LEVELS.length];

// How long after a change to read the agent's level again, to show what it
// really runs at: Claude Code can refuse one, such as max on some models.
const RECHECK_MS = 2500;

// Each agent's effort as the page knows it, by address, so everything that
// shows an agent's effort says the same: { effort, locked, picking (a pick not
// yet in its tab), changed (the last pick is in), error }.
// `read(address)` gives { effort, locked }; `send(address, level, options)`
// changes it.
export function effortStore({ read, send }) {
  const known = new Map();
  const picks = new Map();
  const listeners = new Set();
  const set = (address, fields) => {
    known.set(address, { ...known.get(address), ...fields });
    for (const listener of listeners) listener();
  };
  const get = (address) => known.get(address);
  // The level the agent runs at. A pick on its way stays: it's newer.
  async function load(address) {
    try {
      const { effort, locked } = await read(address);
      if (!picks.has(address)) set(address, { effort, locked, error: null });
    } catch (e) {
      if (!picks.has(address)) set(address, { error: e.message });
    }
  }
  // Put a pick in the agent's tab. A pick made meanwhile goes in after it.
  async function apply(address) {
    const pick = picks.get(address);
    clearTimeout(pick.timer);
    const { level, was, options } = pick;
    let error = null;
    if (level !== was) {
      try {
        await send(address, level, options);
      } catch (e) {
        error = e.message;
      }
    }
    if (pick.level !== level) {
      if (!error) pick.was = level;
      pick.sending = apply(address);
      return pick.sending;
    }
    picks.delete(address);
    if (error) set(address, { effort: was, picking: false, error });
    else set(address, { picking: false, changed: level !== was });
    if (level !== was) setTimeout(() => load(address), RECHECK_MS);
    return undefined;
  }
  // Pick a level: it shows at once, and goes in the agent's tab once the user
  // has picked no other for `wait` ms, so clicking past a level doesn't set it.
  function pick(address, level, { wait = 0, ...options } = {}) {
    const old = picks.get(address);
    clearTimeout(old?.timer);
    const now = old ?? { was: get(address)?.effort ?? null, sending: null };
    Object.assign(now, { level, options });
    picks.set(address, now);
    set(address, { effort: level, picking: true, changed: false, error: null });
    if (!now.sending) now.timer = setTimeout(() => flush(address), wait);
  }
  // Put a pick in now rather than after its wait, and wait until it's in: a
  // message sent next is then answered at that level. Never fails: a pick the
  // board refuses is reported by itself.
  async function flush(address) {
    const pick = picks.get(address);
    if (!pick) return;
    pick.sending ??= apply(address);
    await pick.sending;
  }
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return { get, load, pick, flush, subscribe };
}

const efforts = effortStore({
  read: async (address) => {
    const response = await fetch(`/api/effort?address=${encodeURIComponent(address)}`);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `The board said ${response.status}.`);
    return body;
  },
  send: (address, level, options) => post('/api/effort', { address, level }, options),
});

export const flushEffort = (address) => efforts.flush(address);

// A Claude agent's effort, read again whenever the agent does something, and
// `pick` to change it. Null for any other agent, or before it's known.
export function useEffort(agent) {
  const address = agent?.app === 'claude-code' ? agent.address : null;
  const known = useSyncExternalStore(efforts.subscribe, () => (address ? efforts.get(address) : null)) ?? null;
  useEffect(() => {
    if (address) efforts.load(address);
  }, [address, agent?.turn, agent?.state]);
  const pick = useCallback((level, options) => efforts.pick(address, level, options), [address]);
  return { known, pick };
}
