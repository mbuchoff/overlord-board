import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureContexts } from './browser.mjs';
import { deliveryJourneys } from './delivery.mjs';
import { focusJourneys } from './focus.mjs';
import { listJourneys } from './list.mjs';
import { roundJourneys } from './round.mjs';
import { wakeJourneys } from './wake.mjs';

const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_TEST_PACKAGE || 'playwright');
const engines = process.argv.slice(2);
if (!engines.length) engines.push('chromium', 'webkit');
for (const name of engines) assert(['chromium', 'webkit'].includes(name), `Unknown browser ${name}`);

const root = resolve(fileURLToPath(new URL('../web/dist/', import.meta.url)));
assert(statSync(resolve(root, 'index.html'), { throwIfNoEntry: false })?.isFile(), 'Run npm run build before the page tests.');
const types = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.svg': 'image/svg+xml',
};
// Serve only the built files. Each browser test supplies its own API responses.
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, 'http://127.0.0.1');
  const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (request.method !== 'GET' || !file.startsWith(root + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(response);
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const journeys = [...listJourneys, ...focusJourneys, ...roundJourneys, ...wakeJourneys, ...deliveryJourneys];

async function runBrowser(engine) {
  const browser = await playwright[engine].launch({ timeout: 25_000 });
  let passed = 0;
  let failed = 0;
  console.log(`${engine} ${browser.version()}`);
  try {
    for (const [name, run] of journeys) {
      const context = await browser.newContext({ baseURL: origin, viewport: { width: 1050, height: 800 } });
      const fixture = { origin, pages: [] };
      fixtureContexts.set(context, fixture);
      const step = async (description, action) => {
        const label = `${engine} | ${name} | ${description}`;
        try {
          await action();
          console.log(`PASS ${label}`);
          passed++;
        } catch (error) {
          console.error(`FAIL ${label} | ${String(error.message).replace(/\s+/g, ' ').trim()}`);
          failed++;
        }
      };
      try {
        await run(context, step);
      } catch (error) {
        console.error(`FAIL ${engine} | ${name} | ${error.message}`);
        failed++;
      } finally {
        for (const { unexpected, errors } of fixture.pages) {
          if (!unexpected.length && !errors.length) continue;
          console.error(`FAIL ${engine} | ${name} | Unexpected traffic or browser errors`, { unexpected, errors });
          failed++;
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`${engine} ${passed} steps passed and ${failed} failed.`);
  return failed;
}

try {
  const results = await Promise.allSettled(engines.map(runBrowser));
  for (const result of results) {
    if (result.status === 'rejected') console.error(result.reason);
    if (result.status === 'rejected' || result.value) process.exitCode = 1;
  }
} finally {
  const closed = once(server, 'close');
  server.close();
  await closed;
}
