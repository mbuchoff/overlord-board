// Follow a server's stream of events and keep it going, for a page that shows
// something as it changes (the file page).
//
// The browser reconnects a dropped stream by itself, but not always. It gives
// up when the server refuses it (the file isn't there, the server is
// restarting), so that's retried here, waiting longer each time up to a
// minute. And a stream can die without the page being told: Firefox leaves
// one dead after the Mac sleeps or the server restarts (Mozilla bugs 1251117
// and 1882866). The server pings every 25 seconds, so a stream that has said
// nothing for a minute is replaced, at once when the user comes back to the tab.

export const RETRY_FIRST_MS = 3_000;
export const nextRetry = (ms) => Math.min(ms * 2, 60_000);
export const QUIET_MS = 60_000;
const CHECK_MS = 10_000;

// Opens `url` and calls onOpen() each time a stream opens (so the page can
// load what changed while it wasn't following), on[name](event) for each
// event of that name, and onLive(true|false) as it connects and drops.
// Returns stop(). `env` stands in for the browser in tests.
export function followEvents(url, { onOpen = () => {}, on = {}, onLive = () => {} } = {}, env = browser()) {
  const { EventSource, now, setTimeout, clearTimeout, setInterval, clearInterval, hidden, listen } = env;
  let source = null;
  let heard = now();
  let retry = null;
  let wait = RETRY_FIRST_MS;
  let stopped = false;
  const connect = () => {
    clearTimeout(retry);
    retry = null;
    source?.close();
    heard = now();
    const mine = new EventSource(url);
    source = mine;
    const hear = () => {
      if (source === mine) heard = now();
    };
    mine.addEventListener('open', () => {
      if (stopped || source !== mine) return;
      hear();
      wait = RETRY_FIRST_MS;
      onLive(true);
      onOpen();
    });
    mine.addEventListener('ping', hear);
    for (const [name, handle] of Object.entries(on)) {
      mine.addEventListener(name, (event) => {
        if (stopped || source !== mine) return;
        hear();
        handle(event);
      });
    }
    mine.addEventListener('error', () => {
      if (stopped || source !== mine) return;
      onLive(false);
      // Still CONNECTING: the browser is trying again itself.
      if (mine.readyState !== EventSource.CLOSED) return;
      retry = setTimeout(connect, wait);
      wait = nextRetry(wait);
    });
  };
  // A refused stream already has its retry waiting, and a hidden page waits
  // until the user looks at it again.
  const check = () => {
    if (stopped || retry || hidden() || now() - heard <= QUIET_MS) return;
    onLive(false);
    connect();
  };
  connect();
  const timer = setInterval(check, CHECK_MS);
  const unlisten = listen(check);
  return () => {
    stopped = true;
    clearTimeout(retry);
    clearInterval(timer);
    unlisten();
    source?.close();
  };
}

// The page's own: what followEvents uses outside tests.
function browser() {
  const comingBack = [[document, 'visibilitychange'], [window, 'focus'], [window, 'online'], [window, 'pageshow']];
  return {
    EventSource: globalThis.EventSource,
    now: () => Date.now(),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id),
    setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
    clearInterval: (id) => globalThis.clearInterval(id),
    hidden: () => document.hidden,
    listen: (check) => {
      for (const [target, name] of comingBack) target.addEventListener(name, check);
      return () => {
        for (const [target, name] of comingBack) target.removeEventListener(name, check);
      };
    },
  };
}
