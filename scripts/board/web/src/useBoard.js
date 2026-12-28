import { useEffect, useState } from 'react';

// A new version of the board reloads the page only when the user can't see
// it happen: while the tab is hidden. Until then the bar offers Reload. What
// they typed is kept as a draft either way.
function reloadWhenHidden() {
  if (document.hidden) {
    location.reload();
    return;
  }
  document.addEventListener('visibilitychange', () => document.hidden && location.reload());
}

// The server says something at least this often: a ping every 25 seconds,
// and the board itself after every change and every minute.
const QUIET_MS = 60_000;

// The board's live data, pushed by the server whenever a fleet changes.
//
// A connection can go quiet without the page being told, for example when
// the browser suspends a background tab or the Mac sleeps. So the page keeps
// track of when it last heard from the server; after a quiet minute, or as
// soon as the user comes back to a page that has gone quiet, it says
// "Reconnecting…" instead of "Live" and opens a new connection.
export function useBoard() {
  const [board, setBoard] = useState({ data: null, live: false, error: null, update: false });
  useEffect(() => {
    let boot = null;
    let updating = false;
    let source = null;
    let heard = Date.now();
    let retry = null;
    const connect = () => {
      clearTimeout(retry);
      source?.close();
      heard = Date.now();
      const mine = new EventSource('/api/events');
      source = mine;
      mine.onopen = () => {
        heard = Date.now();
        setBoard((b) => ({ ...b, live: true }));
      };
      mine.addEventListener('ping', () => {
        heard = Date.now();
      });
      mine.onmessage = (event) => {
        heard = Date.now();
        const next = JSON.parse(event.data);
        // A new server run has new code: a promoted stable board reloads, but
        // not in front of the user. Its data still shows meanwhile.
        if (boot && next.boot && next.boot !== boot && !updating) {
          updating = true;
          reloadWhenHidden();
          setBoard((b) => ({ ...b, update: true }));
        }
        if (!updating) boot = next.boot ?? boot;
        setBoard((b) => ({ ...b, live: true, error: next.error || null, data: next.fleets ? next : b.data }));
      };
      mine.onerror = () => {
        setBoard((b) => ({ ...b, live: false }));
        // The browser tries again by itself, unless the server's answer made
        // it give up.
        if (mine.readyState === EventSource.CLOSED && source === mine) retry = setTimeout(connect, 3000);
      };
    };
    const check = () => {
      if (document.hidden || Date.now() - heard <= QUIET_MS) return;
      setBoard((b) => ({ ...b, live: false }));
      connect();
    };
    connect();
    const timer = setInterval(check, 10_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    window.addEventListener('pageshow', check);
    return () => {
      clearInterval(timer);
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      window.removeEventListener('pageshow', check);
      source.close();
    };
  }, []);
  return board;
}

// The time now, updated every so often so "5m ago" stays true.
export function useNow(everyMs = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
