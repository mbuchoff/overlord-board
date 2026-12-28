import { useCallback, useRef, useState } from 'react';
import { post } from './format.js';
import { questionKey } from './question.js';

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

function load() {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY)) ?? []);
  } catch {
    return new Set();
  }
}

// The replies the user marked "Got it" in this browser, and "Got it" itself:
// it hides the entry at once, then, in the background, marks the agent's
// latest answer seen, as opening its tab in Herdr does, so the fleet stops
// showing as new everywhere.
// With `mark` ({ why, text, at, turn }), it's "Didn't need me": the board also
// keeps the reply the user marked as one they didn't need (unneeded.mjs).
// handle and unhandle mark an entry dealt with, or not, without that: a reply
// sent from the list deals with it, and a reply that fails brings it back.
export function useAnswered() {
  const [answered, setAnswered] = useState(load);
  const allow = useRef(clickGuard(GOT_IT_GUARD_MS));
  const change = useCallback((key, dealt) => setAnswered((old) => {
    const next = new Set(old);
    if (dealt) next.add(key);
    else next.delete(key);
    localStorage.setItem(KEY, JSON.stringify([...next].slice(-KEEP)));
    return next;
  }), []);
  const gotIt = useCallback((agent, key = questionKey(agent), mark = null) => {
    if (!allow.current(Date.now())) return;
    change(key, true);
    if (mark) post('/api/unneeded', { address: agent.address, ...mark }, { keepalive: true, background: true }).catch(() => {});
    post('/api/seen', { address: agent.address }, { keepalive: true, background: true }).catch(() => {});
  }, [change]);
  // A fleet's bell pressed again: "Got it" on each of its entries (`needs`).
  // One the user added has no new answer to mark seen. No click guard: the bell
  // stays where it is, so a second click can't reach another entry.
  const takeOff = useCallback((needs) => {
    for (const { agent, why, key } of needs) {
      change(key, true);
      if (why !== 'added') post('/api/seen', { address: agent.address }, { keepalive: true, background: true }).catch(() => {});
    }
  }, [change]);
  const handle = useCallback((key) => change(key, true), [change]);
  const unhandle = useCallback((key) => change(key, false), [change]);
  return { answered, gotIt, takeOff, handle, unhandle };
}
