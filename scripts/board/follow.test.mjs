import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUIET_MS, followEvents, nextRetry } from './web/src/follow.js';

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

// A browser with a clock the test moves: its streams, timers, a tab that can
// be hidden, and the user coming back to it.
function fakeBrowser() {
  let time = 0;
  let id = 0;
  let hidden = false;
  const timers = new Map();
  const comingBack = new Set();
  const streams = [];
  class Stream {
    static CLOSED = CLOSED;
    constructor(url) {
      this.url = url;
      this.readyState = CONNECTING;
      this.handlers = {};
      streams.push(this);
    }
    addEventListener(name, fn) {
      (this.handlers[name] ??= []).push(fn);
    }
    close() {
      this.readyState = CLOSED;
    }
    say(name, readyState = this.readyState) {
      this.readyState = readyState;
      for (const fn of this.handlers[name] ?? []) fn({ type: name });
    }
  }
  const later = (fn, ms) => {
    timers.set(++id, { at: time + ms, fn });
    return id;
  };
  const env = {
    EventSource: Stream,
    now: () => time,
    setTimeout: later,
    clearTimeout: (t) => timers.delete(t),
    setInterval: (fn, ms) => {
      const t = ++id;
      const again = () => timers.set(t, { at: time + ms, fn: () => { again(); fn(); } });
      again();
      return t;
    },
    clearInterval: (t) => timers.delete(t),
    hidden: () => hidden,
    listen: (fn) => {
      comingBack.add(fn);
      return () => comingBack.delete(fn);
    },
  };
  // Move the clock on, running each timer as its time comes.
  const pass = (ms, every = null) => {
    const end = time + ms;
    for (;;) {
      const [next] = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at);
      if (!next) break;
      timers.delete(next[0]);
      time = next[1].at;
      next[1].fn();
      every?.();
    }
    time = end;
  };
  return {
    env,
    streams,
    latest: () => streams.at(-1),
    pass,
    hide: (yes) => { hidden = yes; },
    comeBack: () => [...comingBack].forEach((fn) => fn()),
    timers: () => timers.size,
  };
}

function follow(browser) {
  const seen = { opens: 0, changes: 0, live: [] };
  const stop = followEvents('/api/file-events?x', {
    onOpen: () => seen.opens++,
    on: { change: () => seen.changes++ },
    onLive: (live) => seen.live.push(live),
  }, browser.env);
  return { seen, stop };
}

test('a stream that keeps pinging stays the one stream, and each change is passed on', () => {
  const browser = fakeBrowser();
  const { seen } = follow(browser);
  browser.latest().say('open', OPEN);
  for (let i = 0; i < 12; i++) {
    browser.pass(25_000);
    browser.latest().say('ping');
  }
  browser.latest().say('change');
  assert.equal(browser.streams.length, 1);
  assert.deepEqual(seen, { opens: 1, changes: 1, live: [true] });
});

test('a stream that dies without the page being told (no ping for a minute) is replaced, and the page loads again when the new one opens', () => {
  const browser = fakeBrowser();
  const { seen } = follow(browser);
  const first = browser.latest();
  first.say('open', OPEN);
  browser.pass(QUIET_MS - 5_000);
  assert.equal(browser.streams.length, 1, 'a quiet stream is given a minute');
  browser.pass(20_000);
  assert.equal(browser.streams.length, 2);
  assert.equal(first.readyState, CLOSED, 'the dead stream is closed');
  assert.deepEqual(seen.live, [true, false], 'the header says it is reconnecting');
  browser.latest().say('open', OPEN);
  assert.equal(seen.opens, 2, 'the file is loaded again, for what changed meanwhile');
  assert.deepEqual(seen.live, [true, false, true]);
});

test("a stream the browser says it's reconnecting but never reopens is replaced after a quiet minute", () => {
  const browser = fakeBrowser();
  const { seen } = follow(browser);
  browser.latest().say('open', OPEN);
  browser.pass(10_000);
  browser.latest().say('error', CONNECTING);
  assert.deepEqual(seen.live, [true, false]);
  browser.pass(45_000);
  assert.equal(browser.streams.length, 1, 'the browser is given its own minute to reconnect');
  browser.pass(20_000);
  assert.equal(browser.streams.length, 2);
});

test("events from a stream that's been replaced are ignored", () => {
  const browser = fakeBrowser();
  const { seen } = follow(browser);
  const first = browser.latest();
  first.say('open', OPEN);
  browser.pass(QUIET_MS + 10_000);
  first.say('change');
  first.say('error', CLOSED);
  assert.equal(browser.streams.length, 2, 'no retry for the old stream');
  assert.deepEqual(seen, { opens: 1, changes: 0, live: [true, false] });
});

test('a refused stream is tried again, waiting longer each time up to a minute, with no other stream opened meanwhile', () => {
  const browser = fakeBrowser();
  follow(browser);
  const opened = [];
  let count = browser.streams.length;
  const refuse = () => {
    if (browser.streams.length === count) return;
    count = browser.streams.length;
    opened.push(browser.env.now());
    browser.latest().say('error', CLOSED);
  };
  browser.latest().say('error', CLOSED);
  browser.pass(4 * 60_000, refuse);
  assert.deepEqual(opened, [3_000, 9_000, 21_000, 45_000, 93_000, 153_000, 213_000]);
  assert.equal(nextRetry(48_000), 60_000);
});

test('once a refused stream opens, the next refusal waits the first few seconds again', () => {
  const browser = fakeBrowser();
  follow(browser);
  browser.latest().say('error', CLOSED);
  browser.pass(3_000);
  browser.latest().say('error', CLOSED);
  browser.pass(6_000);
  browser.latest().say('open', OPEN);
  browser.latest().say('error', CLOSED);
  const before = browser.streams.length;
  browser.pass(3_000);
  assert.equal(browser.streams.length, before + 1);
});

test('a hidden tab waits, and gets a new stream as soon as the user comes back to it', () => {
  const browser = fakeBrowser();
  const { seen } = follow(browser);
  browser.latest().say('open', OPEN);
  browser.hide(true);
  browser.pass(10 * 60_000);
  assert.equal(browser.streams.length, 1);
  browser.hide(false);
  browser.comeBack();
  assert.equal(browser.streams.length, 2);
  browser.latest().say('open', OPEN);
  assert.equal(seen.opens, 2);
});

test('coming back to a tab whose stream is fine changes nothing', () => {
  const browser = fakeBrowser();
  follow(browser);
  browser.latest().say('open', OPEN);
  browser.pass(20_000);
  browser.comeBack();
  assert.equal(browser.streams.length, 1);
});

test('stop() closes the stream and opens no other', () => {
  const browser = fakeBrowser();
  const { stop } = follow(browser);
  browser.latest().say('error', CLOSED);
  stop();
  browser.pass(10 * 60_000);
  browser.comeBack();
  assert.equal(browser.streams.length, 1);
  assert.equal(browser.latest().readyState, CLOSED);
  assert.equal(browser.timers(), 0);
});
