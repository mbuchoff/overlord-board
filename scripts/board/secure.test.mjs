import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { secretLooking } from './artifacts.mjs';
import { ownerName, saveSecure as save, secureDir, secureName, sweepSecure } from './secure.mjs';
import { secureLine } from './web/src/secure.js';

// `dir` is an agent's folder, and the records are kept beside it.
const within = async (work) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'secure-test-'));
  const dir = path.join(root, 'fleet');
  await mkdir(dir);
  try {
    return await work(dir);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};
const recordsOf = (dir) => path.join(dir, '..', 'records');
const saveSecure = (dir, ...rest) => save(recordsOf(dir), dir, ...rest);
const owners = (dir) => readdir(secureDir(dir));
const mode = async (file) => (await stat(file)).mode & 0o777;

test("secure text is saved in the agent's folder exactly as pasted, readable only by the user", () => within(async (dir) => {
  const { path: file } = await saveSecure(dir, 't7.s1', 'Archive password', [Buffer.from('p@ss '), Buffer.from('wörd\n')]);
  assert.equal(path.dirname(file), path.join(dir, '.secrets', 't7.s1'));
  assert.equal(await readFile(file, 'utf8'), 'p@ss wörd\n');
  assert.equal(await mode(file), 0o600);
  assert.equal(await mode(path.dirname(file)), 0o700);
}));

test('the board keeps where a text is, not the text or its name', () => within(async (dir) => {
  const { path: file } = await saveSecure(dir, 't7.s1', 'Archive', [Buffer.from('hunter2')]);
  const [record, ...others] = await readdir(recordsOf(dir));
  assert.deepEqual(others, []);
  assert.equal(await readFile(path.join(recordsOf(dir), record), 'utf8'), path.dirname(file));
}));

test("git ignores a text saved in a repository, and the user's own files in .secrets are left alone", () => within(async (dir) => {
  execFileSync('git', ['init', '-q', dir]);
  await mkdir(secureDir(dir));
  await writeFile(path.join(secureDir(dir), 'mine.txt'), 'keep');
  await saveSecure(dir, 't7.s1', 'a', [Buffer.from('x')]);
  const untracked = execFileSync('git', ['-C', dir, 'status', '--porcelain', '-uall'], { encoding: 'utf8' });
  assert.equal(untracked, '?? .secrets/mine.txt\n');
  const missing = new Map();
  await sweep(dir, [], missing, 0);
  await sweep(dir, [], missing, 120_000);
  assert.deepEqual(await owners(dir), ['mine.txt']);
}));

test('a file name comes from the label, is safe in a shell and is never reused', () => {
  assert.match(secureName('Archive password (dev)'), /^archive-password-dev-[0-9a-f]{8}\.txt$/);
  assert.match(secureName('../../$(rm x)'), /^rm-x-[0-9a-f]{8}\.txt$/);
  assert.match(secureName(''), /^secure-text-[0-9a-f]{8}\.txt$/);
  assert.notEqual(secureName('a'), secureName('a'));
});

test('empty or too long text is refused and nothing is written', () => within(async (dir) => {
  await assert.rejects(saveSecure(dir, 't7.s1', '', [Buffer.from(' \n')]), { status: 400 });
  await assert.rejects(saveSecure(dir, 't7.s1', '', [Buffer.alloc(60, 'a'), Buffer.alloc(60, 'a')], { limit: 100 }), { status: 413 });
  assert.deepEqual(await readdir(dir), []);
  await assert.rejects(readdir(recordsOf(dir)), { code: 'ENOENT' });
}));

const sweep = (dir, live, missing, now) => sweepSecure(recordsOf(dir), { isLive: ({ address, session }) => live.includes(ownerName(address, session)), missing, now });

test("a conversation's texts are deleted once it has been gone for two minutes; others' stay", () => within(async (dir) => {
  await saveSecure(dir, 't7.s1', 'a', [Buffer.from('x')]);
  await saveSecure(dir, 't7.s2', 'b', [Buffer.from('y')]);
  const missing = new Map();
  const now = Date.now();
  await sweep(dir, ['t7.s2'], missing, now);
  assert.equal((await owners(dir)).length, 2);
  assert.deepEqual(await sweep(dir, ['t7.s2'], missing, now + 120_000), { ended: 1, old: 0 });
  assert.deepEqual(await owners(dir), ['t7.s2']);
}));

test("nothing of an ended conversation is left: no folder and no record", () => within(async (dir) => {
  await saveSecure(dir, 't7.s1', 'a', [Buffer.from('x')]);
  const missing = new Map();
  await sweep(dir, [], missing, 0);
  await sweep(dir, [], missing, 120_000);
  assert.deepEqual(await readdir(dir), []);
  assert.deepEqual(await readdir(recordsOf(dir)), []);
}));

test('a conversation that comes back within two minutes keeps its texts, and its time starts again', () => within(async (dir) => {
  await saveSecure(dir, 't7.s1', 'a', [Buffer.from('x')]);
  const missing = new Map();
  const now = Date.now();
  await sweep(dir, [], missing, now);
  await sweep(dir, ['t7.s1'], missing, now + 60_000);
  await sweep(dir, [], missing, now + 130_000);
  assert.deepEqual(await owners(dir), ['t7.s1']);
}));

test('a text over a week old is deleted though its conversation is still open', () => within(async (dir) => {
  const old = (await saveSecure(dir, 't7.s1', 'old', [Buffer.from('x')])).path;
  const fresh = (await saveSecure(dir, 't7.s1', 'fresh', [Buffer.from('y')])).path;
  const past = new Date(Date.now() - 8 * 24 * 3600_000);
  await utimes(old, past, past);
  assert.deepEqual(await sweep(dir, ['t7.s1'], new Map(), Date.now()), { ended: 0, old: 1 });
  // What makes git ignore the folder stays, however old.
  await utimes(path.join(path.dirname(fresh), '.gitignore'), past, past);
  assert.deepEqual(await sweep(dir, ['t7.s1'], new Map(), Date.now()), { ended: 0, old: 0 });
  assert.deepEqual((await readdir(path.dirname(fresh))).sort(), ['.gitignore', path.basename(fresh)].sort());
}));

test('an owner is a terminal on this Mac, with its session when known', () => {
  assert.equal(ownerName('t7', 'ab-12'), 't7.ab-12');
  assert.equal(ownerName('t7', null), 't7');
  assert.throws(() => ownerName('../x', 'ab'));
});

test('the board never serves a saved text, whatever its label', () => {
  assert.ok(secretLooking(path.join(secureDir('/repos/fleet'), 't7.s1', secureName('notes'))));
});

test('the message names the file and the label, and says how to use it', () => {
  const line = secureLine('/data/secrets/archive-1234abcd.txt', ' Archive\npassword ');
  assert.match(line, /^Secure text \(Archive password\) is in \/data\/secrets\/archive-1234abcd\.txt\. /);
  assert.match(line, /don't print/);
  assert.match(secureLine('/x.txt', ''), /^Secure text is in \/x\.txt\. /);
});
