import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { epoch, event } from './fixtures.mjs';

export const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
export const link = (page, name) => page.getByRole('link', { name, exact: typeof name === 'string' });
export const focus = (page) => page.locator('main.focus');
export const focusButton = (page, name) => button(focus(page), name);
export const replyBox = (page) => focus(page).getByRole('textbox', { name: /reply to/i });

export async function waitFor(read, test, expected) {
  const until = Date.now() + 1800;
  let actual;
  do {
    actual = await read();
    if (test(actual)) return actual;
    await delay(50);
  } while (Date.now() < until);
  assert.fail('Expected ' + expected + '. Observed ' + JSON.stringify(actual));
}

export const see = (locator) => locator.waitFor({ state: 'visible' });
export const absent = (locator) => locator.waitFor({ state: 'hidden' });
export const hasText = (locator, expected) => waitFor(
  () => locator.allTextContents().then((values) => values.join(' ')),
  (text) => typeof expected === 'string' ? text.includes(expected) : expected.test(text),
  String(expected),
);
export const onCard = (page, name) => hasText(page.locator('.focus-head'), name);

export const fixtureContexts = new WeakMap();

export async function scenario(context, fleets, {
  route = '#/focus', data = {}, preferences = {}, responses = {}, viewport, clock = true,
} = {}) {
  let snapshot = event(fleets, data);
  const page = await context.newPage();
  if (viewport) await page.setViewportSize(viewport);
  page.setDefaultTimeout(4500);
  const posts = [];
  const unexpected = [];
  const errors = [];
  const state = { snapshot, posts, unexpected, errors };
  const { origin, pages } = fixtureContexts.get(context);
  pages.push(state);
  page.on('pageerror', (error) => errors.push(error.message));
  if (clock) await page.clock.install({ time: new Date(epoch) });
  await page.route('**/*', async (req) => {
    const request = req.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      unexpected.push(request.method() + ' ' + url.href);
      return req.abort();
    }
    if (url.pathname.startsWith('/api/')) {
      const method = request.method();
      const path = url.pathname;
      const agent = snapshot.fleets.flatMap((entry) => entry.agents).find((entry) => entry.address === url.searchParams.get('address'));
      const history = agent?.reply ? [{
        id: 'reply-' + agent.reply.at, text: agent.reply.text, at: agent.reply.at, who: 'agent', final: true,
      }] : [];
      const defaults = {
        'GET /api/history': { messages: history, more: false },
        'GET /api/effort': { effort: 'medium', options: [] },
        'GET /api/screen': { text: 'Synthetic terminal output' },
        'GET /api/close-plan': { items: [agent?.address], end: [], containers: [], busy: [] },
      };
      const key = method + ' ' + path;
      const body = method !== 'POST' ? undefined
        : request.headers()['content-type']?.includes('application/json') ? request.postDataJSON()
          : request.postData();
      if (method === 'POST') posts.push({ path, body });
      const override = responses[key];
      const result = typeof override === 'function' ? await override(body) : override;
      if (result) return req.fulfill({ status: result.status ?? 200, json: result.json ?? {} });
      if (Object.hasOwn(defaults, key)) return req.fulfill({ json: defaults[key] });
      unexpected.push(key);
      return req.fulfill({ status: 404, json: { error: 'No test response configured for ' + key } });
    }
    return req.continue();
  });
  await page.addInitScript(({ snapshot, preferences }) => {
    if (!sessionStorage.getItem('test-page-preferences')) {
      for (const [name, value] of Object.entries(preferences)) localStorage.setItem(name, value);
      sessionStorage.setItem('test-page-preferences', 'yes');
    }
    window.EventSource = class {
      static CLOSED = 2;
      constructor() {
        this.readyState = 1;
        window.fixtureEvents = this;
        setTimeout(() => {
          this.onopen?.();
          this.onmessage?.({ data: sessionStorage.getItem('test-page-event') ?? JSON.stringify(snapshot) });
        }, 0);
      }
      close() { this.readyState = 2; }
      addEventListener() {}
    };
  }, { snapshot, preferences });
  await page.goto(origin + '/' + route);
  async function setSnapshot(newFleets, extra, publish) {
    snapshot = event(newFleets, extra);
    state.snapshot = snapshot;
    if (publish) await page.waitForFunction(() => typeof window.fixtureEvents?.onmessage === 'function');
    await page.evaluate(({ snapshot, publish }) => {
      const data = JSON.stringify(snapshot);
      sessionStorage.setItem('test-page-event', data);
      // For a reload, deliver this event from the new page's EventSource.
      if (publish) window.fixtureEvents.onmessage({ data });
    }, { snapshot, publish });
  }
  return {
    page, state,
    push: (newFleets, extra = data) => setSnapshot(newFleets, extra, true),
    reloadWith: async (newFleets, extra = data) => {
      await setSnapshot(newFleets, extra, false);
      await page.reload();
    },
    post: async (path) => waitFor(
      () => posts.filter((post) => post.path === path),
      (found) => found.length > 0,
      'the browser to POST ' + path,
    ),
  };
}
