import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { saveUpload, uploadName } from './upload.mjs';

test("an uploaded file keeps its name, without any folder part or characters a file name can't hold", () => {
  assert.equal(uploadName('../../etc/passwd'), 'passwd');
  assert.equal(uploadName('C:\\Users\\me\\FW_ Garden club newsletter.eml'), 'FW_ Garden club newsletter.eml');
  assert.equal(uploadName('notes\u0000\nfor:you.txt'), 'notes for_you.txt');
});

test('an uploaded file whose name would hide it in the folder, or has no name, gets a plain one', () => {
  assert.equal(uploadName('.env'), 'env');
  assert.equal(uploadName(''), 'upload');
  assert.equal(uploadName('...'), 'upload');
});

test('a very long upload name is shortened and keeps its extension', () => {
  const name = uploadName(`${'quarterly report '.repeat(20)}.eml`);
  assert.ok(name.length <= 120, name);
  assert.match(name, /^quarterly report.*\.eml$/);
});

const within = async (work) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'upload-test-'));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

test('an upload never replaces a file already in the folder: it is saved beside it as name-2, name-3', () => within(async (dir) => {
  await writeFile(path.join(dir, 'mail.eml'), 'original');
  const second = await saveUpload(dir, 'mail.eml', [Buffer.from('second')], { limit: 100 });
  const third = await saveUpload(dir, 'mail.eml', [Buffer.from('third')], { limit: 100 });
  assert.deepEqual([second.name, third.name], ['mail-2.eml', 'mail-3.eml']);
  assert.equal(second.path, path.join(dir, 'mail-2.eml'));
  assert.equal(second.bytes, 6);
  assert.equal(await readFile(path.join(dir, 'mail.eml'), 'utf8'), 'original');
  assert.equal(await readFile(third.path, 'utf8'), 'third');
}));

test('an upload larger than the limit is refused and leaves nothing in the folder', () => within(async (dir) => {
  await assert.rejects(saveUpload(dir, 'big.bin', [Buffer.alloc(60), Buffer.alloc(60)], { limit: 100 }), /larger than/);
  assert.deepEqual(await readdir(dir), []);
}));
