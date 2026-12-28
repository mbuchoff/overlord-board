import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dropHeld, HELD_KEEP_MS, heldFiles, holdFile, placeHeld, sweepHeld, withFiles } from './held.mjs';

async function within(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'held-test-'));
  const held = path.join(root, 'held');
  const fleet = path.join(root, 'fleet');
  await mkdir(fleet);
  try {
    await run({ held, fleet });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
const hold = (dir, name, text) => holdFile(dir, name, [Buffer.from(text)], { limit: 100 });

test("files attached to a new fleet land in its folder under their own names, beside any file already there, two of one name included", () => within(async ({ held, fleet }) => {
  await writeFile(path.join(fleet, 'mail.eml'), 'already there');
  const ids = [(await hold(held, 'mail.eml', 'one')).id, (await hold(held, 'mail.eml', 'two')).id, (await hold(held, 'a b.txt', 'three')).id];
  const placed = await placeHeld(await heldFiles(held, ids), fleet);
  assert.deepEqual(placed.map((p) => path.basename(p)), ['mail-2.eml', 'mail-3.eml', 'a b.txt']);
  assert.deepEqual(await Promise.all(placed.map((p) => readFile(p, 'utf8'))), ['one', 'two', 'three']);
  assert.equal(await readFile(path.join(fleet, 'mail.eml'), 'utf8'), 'already there');
}));

test('attached files stay held until dropped, so a start that failed can be tried again', () => within(async ({ held, fleet }) => {
  const { id } = await hold(held, 'a.txt', 'a');
  const files = await heldFiles(held, [id]);
  await placeHeld(files, fleet);
  assert.equal((await heldFiles(held, [id])).length, 1);
  await dropHeld(held, files);
  await assert.rejects(heldFiles(held, [id]), /attach it again/);
}));

test("only ids the board gave name a held file, never a path", () => within(async ({ held }) => {
  await hold(held, 'a.txt', 'a');
  for (const ids of [['../fleet'], [''], ['.'], [7], 'abc', {}]) await assert.rejects(heldFiles(held, ids), /aren't files attached here/);
  assert.deepEqual(await heldFiles(held, undefined), []);
}));

test('a file over the limit is refused and nothing of it is kept', () => within(async ({ held }) => {
  await assert.rejects(holdFile(held, 'big.bin', [Buffer.alloc(200)], { limit: 100 }), /larger than/);
  assert.deepEqual(await readdir(held), []);
}));

test('files attached and never used are deleted after a week, not before', () => within(async ({ held }) => {
  await sweepHeld(held); // no folder yet
  const { id } = await hold(held, 'a.txt', 'a');
  await sweepHeld(held, { now: Date.now() + HELD_KEEP_MS - 60_000 });
  assert.equal((await heldFiles(held, [id])).length, 1);
  await sweepHeld(held, { now: Date.now() + HELD_KEEP_MS + 60_000 });
  assert.deepEqual(await readdir(held), []);
}));

test('the task names each attached file on a line of its own after the request, and alone when there is no request', () => {
  assert.equal(withFiles('Read these', ['/r/a.txt', '/r/b.txt']), 'Read these\n\nAttached file: /r/a.txt\nAttached file: /r/b.txt');
  assert.equal(withFiles('', ['/r/a.txt']), 'Attached file: /r/a.txt');
  assert.equal(withFiles('Just this', []), 'Just this');
});
