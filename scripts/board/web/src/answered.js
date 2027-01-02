import { useCallback, useEffect, useRef, useState } from 'react';
import { post } from './format.js';
import { questionKey, sentKey } from './question.js';

const KEY = 'overlord-board.answered';
const KEEP = 200;

// After a "Got it", the entry below moves up into its place. Clicks on
// "Got it" this soon after are ignored, so the second click of a double-click
// doesn't mark the entry that moved up.
export const GOT_IT_GUARD_MS = 500;

export function clickGuard(ms) {
  let until = -Infinity;
  return (now) => {
    if (now < until) return false;
    until = now + ms;
    return true;
  };
}

function marks(raw) {
  try {
    const entries = JSON.parse(raw);
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
}

const load = () => new Set(marks(localStorage.getItem(KEY)));

// An ordinary trim drops the oldest marks first. A stale writer can instead
// remove one newer than marks it kept. Storage events expose the overwritten
// array even when the writer read an older copy before saving.
function overwritten(owned, before, after) {
  const kept = new Set(after);
  const oldest = after.length === KEEP ? before.findIndex((key) => kept.has(key)) : 0;
  return before.filter((key, i) => {
    if (!owned.has(key) || kept.has(key)) return false;
    if (oldest < 0 || i < oldest) {
      owned.delete(key);
      return false;
    }
    return true;
  });
}

// The replies the user marked "Got it" in this browser, and "Got it" itself:
// it hides the entry at once, then, in the background, marks the agent's
// latest answer seen, as opening its tab in Herdr does, so the fleet stops
// showing as new everywhere.
// With `mark` ({ why, text, at, turn }), it's "Didn't need me": the board also
// keeps the reply the user marked as one they didn't need (unneeded.mjs).
// A delivered reply also deals with the entry, with its own mark so a later
// wake can still tell whether the user pressed Got it on the original reply.
export function useAnswered() {
  const [answered, setAnswered] = useState(load);
  const [answering, setAnswering] = useState(() => new Set());
  const allow = useRef(clickGuard(GOT_IT_GUARD_MS));
  const owned = useRef(new Set());
  useEffect(() => {
    const sync = (event) => {
      if (event.key !== KEY && event.key !== null) return;
      const current = load();
      setAnswered(current);
      if (event.newValue == null) {
        owned.current.clear();
        return;
      }
      const before = marks(event.oldValue);
      const after = marks(event.newValue);
      const lost = overwritten(owned.current, before, after);
      if (!lost.length) return;
      const previous = new Set(before);
      const added = new Set(after.filter((key) => !previous.has(key)));
      navigator.locks.request(KEY, () => {
        const latest = [...load()];
        const present = new Set(latest);
        const missing = lost.filter((key) => owned.current.has(key) && !present.has(key));
        if (!missing.length) return;
        // A restored mark predates the write that displaced it.
        const at = latest.findIndex((key) => added.has(key));
        latest.splice(at < 0 ? latest.length : at, 0, ...missing);
        const kept = latest.slice(-KEEP);
        if (!missing.some((key) => kept.includes(key))) return;
        localStorage.setItem(KEY, JSON.stringify(kept));
        setAnswered(new Set(kept));
      }).catch(() => {});
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const change = useCallback((keys) => navigator.locks.request(KEY, () => {
    const next = load();
    for (const key of keys) {
      next.delete(key);
      next.add(key);
    }
    const kept = [...next].slice(-KEEP);
    localStorage.setItem(KEY, JSON.stringify(kept));
    const local = new Set([...owned.current, ...keys]);
    owned.current = new Set(kept.filter((key) => local.has(key)));
    setAnswered(new Set(kept));
  }), []);
  const rememberRead = useCallback((fleet) => {
    const keys = fleet.agents
      .filter((agent) => !agent.unseen && agent.reply?.at != null)
      .map(questionKey);
    if (keys.length) return change(keys);
  }, [change]);
  const acknowledge = useCallback(async (agent, key) => {
    setAnswering((old) => new Set(old).add(key));
    try {
      await post('/api/seen', { address: agent.address }, { keepalive: true, background: true });
      await change([key]);
      return true;
    } catch {
      return false;
    } finally {
      setAnswering((old) => new Set([...old].filter((item) => item !== key)));
    }
  }, [change]);
  const gotIt = useCallback((agent, key = questionKey(agent), mark = null) => {
    if (!allow.current(Date.now())) return;
    if (mark) post('/api/unneeded', { address: agent.address, ...mark }, { keepalive: true, background: true }).catch(() => {});
    return acknowledge(agent, key);
  }, [acknowledge]);
  // One the user added has no new answer to mark seen.
  const takeOff = useCallback((needs) => {
    for (const { agent, why, key } of needs) {
      if (why === 'added') change([key]).catch(() => {});
      else acknowledge(agent, key);
    }
  }, [acknowledge, change]);
  const handle = useCallback((key) => change([sentKey(key)]), [change]);
  return { answered, answering, gotIt, takeOff, handle, rememberRead };
}
