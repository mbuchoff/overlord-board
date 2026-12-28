import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileSignature, watchDocument, watchFileChanges } from './filewatch.mjs';

const folder = () => mkdtemp(path.join(os.tmpdir(), 'board-filewatch-'));

// Resolves at the next change the watcher reports, or rejects after `ms`.
function nextChange(file, options = {}, ms = 2000) {
  let stop;
  const seen = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no change seen')), ms);
    stop = watchFileChanges(file, () => {
      clearTimeout(timer);
      resolve();
    }, { settleMs: 20, pollMs: 200, ...options });
  });
  return { seen: seen.finally(() => stop()), stop: () => stop() };
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test("a file's signature changes when it's written, and is 'gone' once it's deleted", async () => {
  const dir = await folder();
  const file = path.join(dir, 'notes.md');
  await writeFile(file, 'one');
  const before = await fileSignature(file);
  await writeFile(file, 'one, two');
  assert.notEqual(await fileSignature(file), before);
  await rm(file);
  assert.equal(await fileSignature(file), 'gone');
});

test('saving the file reports a change', async () => {
  const dir = await folder();
  const file = path.join(dir, 'notes.md');
  await writeFile(file, 'one');
  const { seen } = nextChange(file);
  await pause(50);
  await writeFile(file, 'one, two');
  await seen;
});

test('a save that writes a new file and renames it over the old one reports a change', async () => {
  const dir = await folder();
  const file = path.join(dir, 'notes.md');
  await writeFile(file, 'one');
  const { seen } = nextChange(file);
  await pause(50);
  await writeFile(path.join(dir, '.notes.md.tmp'), 'two');
  await rename(path.join(dir, '.notes.md.tmp'), file);
  await seen;
});

test('deleting the file reports a change, so the page can say it is gone', async () => {
  const dir = await folder();
  const file = path.join(dir, 'notes.md');
  await writeFile(file, 'one');
  const { seen } = nextChange(file);
  await pause(50);
  await rm(file);
  await seen;
});

test('the poll alone sees a change, for folders whose watch misses it', async () => {
  const dir = await folder();
  const file = path.join(dir, 'notes.md');
  await writeFile(file, 'one');
  // A settle longer than the test: only the poll can report in time.
  const { seen } = nextChange(file, { settleMs: 60_000, pollMs: 100 });
  await pause(50);
  await writeFile(file, 'one, two, three');
  await seen;
});

test('other files in the folder changing, or nothing changing, reports nothing', async () => {
  const dir = await folder();
  const file = path.join(dir, 'notes.md');
  await writeFile(file, 'one');
  const { seen } = nextChange(file, {}, 600);
  await pause(50);
  await writeFile(path.join(dir, 'other.md'), 'x');
  await assert.rejects(seen, /no change seen/);
});

// Each change watchDocument reports, counted, for a markdown file that shows
// the pictures named on its lines.
async function watchedDocument(dir) {
  const doc = path.join(dir, 'notes.md');
  const picturesOf = async () => (await readFile(doc, 'utf8')).split('\n').filter(Boolean).map((name) => path.join(dir, name));
  const changes = { count: 0 };
  const stop = watchDocument(doc, picturesOf, () => changes.count++, { settleMs: 20, pollMs: 100 });
  await stop.ready;
  await pause(50);
  return { doc, changes, stop };
}

const until = async (ok, ms = 2000) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(25)) if (ok()) return;
  throw new Error('timed out');
};

test("a markdown file's page hears when a picture it shows changes, without the file changing", async () => {
  const dir = await folder();
  await writeFile(path.join(dir, 'notes.md'), 'a.png\n');
  await writeFile(path.join(dir, 'a.png'), 'one');
  const { changes, stop } = await watchedDocument(dir);
  await writeFile(path.join(dir, 'a.png'), 'two');
  await until(() => changes.count === 1);
  stop();
});

test('a picture the file starts showing after an edit is followed from then on, and one it stops showing is not', async () => {
  const dir = await folder();
  await writeFile(path.join(dir, 'notes.md'), 'a.png\n');
  await writeFile(path.join(dir, 'a.png'), 'one');
  await writeFile(path.join(dir, 'b.png'), 'one');
  const { doc, changes, stop } = await watchedDocument(dir);
  await writeFile(doc, 'b.png\n');
  await until(() => changes.count === 1);
  await pause(100);
  await writeFile(path.join(dir, 'b.png'), 'two');
  await until(() => changes.count === 2);
  await writeFile(path.join(dir, 'a.png'), 'two');
  await pause(400);
  assert.equal(changes.count, 2);
  stop();
});

test('a picture the file shows that comes into being later is reported when it appears', async () => {
  const dir = await folder();
  await writeFile(path.join(dir, 'notes.md'), 'later.png\n');
  const { changes, stop } = await watchedDocument(dir);
  await writeFile(path.join(dir, 'later.png'), 'here now');
  await until(() => changes.count === 1);
  stop();
});
