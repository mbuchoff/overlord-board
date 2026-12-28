import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, writeFile, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileKind, linksIn, localPath, newestLinks, pictureIn, picturesIn, rememberLinks, servable } from './artifacts.mjs';

test("a message's links are its markdown links, with their text", () => {
  const text = "Here's the reply: [seed-list.md](/Users/me/repos/garden-1-x/seed-list.md). See [Review 12](https://example.com/reviews/12) and [the plan](docs/plan.md).";
  assert.deepEqual(linksIn(text), [
    { label: 'seed-list.md', href: '/Users/me/repos/garden-1-x/seed-list.md' },
    { label: 'Review 12', href: 'https://example.com/reviews/12' },
    { label: 'the plan', href: 'docs/plan.md' },
  ]);
});

test("a picture an agent embeds in a reply with ![…](…) counts as a link to it, so the board serves it like a linked file", () => {
  assert.deepEqual(linksIn('The page: ![Package page](shots/page.png)'), [{ label: 'Package page', href: 'shots/page.png' }]);
});

test("a link to a file whose name has spaces, written in angle brackets as markdown allows, is a link to that file", () => {
  const text = 'The draft: [Community garden - draft.md](</Users/me/repos/x/Community garden - draft.md>), and the shot: ![Its page](<shots/the page.png>).';
  assert.deepEqual(linksIn(text), [
    { label: 'Community garden - draft.md', href: '/Users/me/repos/x/Community garden - draft.md' },
    { label: 'Its page', href: 'shots/the page.png' },
  ]);
});

test("a link to a file on this Mac is read from the agent's folder when it's relative, and web links and anchors aren't files", () => {
  const folder = '/Users/me/repos/garden-1-x';
  assert.equal(localPath('/Users/me/repos/garden-1-x/a.md', folder), '/Users/me/repos/garden-1-x/a.md');
  assert.equal(localPath('file:///Users/me/repos/garden-1-x/a%20b.md', folder), '/Users/me/repos/garden-1-x/a b.md');
  assert.equal(localPath('docs/plan.md', folder), '/Users/me/repos/garden-1-x/docs/plan.md');
  assert.equal(localPath('https://claude.ai/artifacts/1', folder), null);
  assert.equal(localPath('#section', folder), null);
  assert.equal(localPath('mailto:a@b.c', folder), null);
});

test('the board shows markdown and text in the page, shows pictures, and offers anything else as a download', () => {
  assert.equal(fileKind('/a/reply.md'), 'markdown');
  assert.equal(fileKind('/a/run.log'), 'text');
  assert.equal(fileKind('/a/shot.png'), 'image');
  assert.equal(fileKind('/a/page.html'), 'download');
  assert.equal(fileKind('/a/icon.svg'), 'download');
});

async function workspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'board-artifacts-'));
  const folder = path.join(root, 'garden-1-x');
  await mkdir(folder);
  await writeFile(path.join(folder, 'seed-list.md'), '# Hi');
  await writeFile(path.join(folder, 'archive-creds.md'), 'secret');
  await writeFile(path.join(folder, '.env'), 'A=1');
  await writeFile(path.join(root, 'outside.md'), 'not the fleet\'s');
  await symlink(path.join(root, 'outside.md'), path.join(folder, 'sneaky.md'));
  return { root, folder };
}

test("the board serves a file inside the fleet's folder", async () => {
  const { folder } = await workspace();
  const file = await servable(path.join(folder, 'seed-list.md'), folder);
  assert.equal(file.size, 4);
});

test("the board refuses a file outside the fleet's folder, even through a link or ..", async () => {
  const { folder } = await workspace();
  await assert.rejects(servable(path.join(folder, '..', 'outside.md'), folder), /outside/);
  await assert.rejects(servable(path.join(folder, 'sneaky.md'), folder), /outside/);
});

test('the board refuses a file whose name looks like it holds secrets', async () => {
  const { folder } = await workspace();
  await assert.rejects(servable(path.join(folder, 'archive-creds.md'), folder), /secret/);
  await assert.rejects(servable(path.join(folder, '.env'), folder), /secret/);
});

test('a link to a line of a file (a.md:12, a.md:12:5, a.md:12-20), as agents point at one, is served as that file', async () => {
  const { folder } = await workspace();
  const real = await realpath(path.join(folder, 'seed-list.md'));
  for (const at of [':12', ':12:5', ':12-20']) {
    const file = await servable(path.join(folder, `seed-list.md${at}`), folder);
    assert.equal(file.path, real);
    assert.equal(file.kind, 'markdown');
  }
});

test('a file whose own name ends in a colon and a number is served as itself', async () => {
  const { folder } = await workspace();
  await writeFile(path.join(folder, 'notes.txt:3'), 'its own file');
  await writeFile(path.join(folder, 'notes.txt'), 'another file');
  const file = await servable(path.join(folder, 'notes.txt:3'), folder);
  assert.equal(path.basename(file.path), 'notes.txt:3');
});

test("a link to a line of a file is still refused when the file isn't there, is outside the folder or looks like it holds secrets", async () => {
  const { folder } = await workspace();
  await writeFile(path.join(folder, 'server.pem'), 'key');
  await assert.rejects(servable(path.join(folder, 'gone.md:12'), folder), /isn't there/);
  await assert.rejects(servable(path.join(folder, 'sneaky.md:12'), folder), /outside/);
  await assert.rejects(servable(path.join(folder, 'server.pem:3'), folder), /secret/);
});

// A linked markdown file in a subfolder of the agent's folder, showing a
// picture beside it, with an unshown picture, a picture outside the folder,
// a secret-looking one and a text file also mentioned.
async function reportWithPictures() {
  const { root, folder } = await workspace();
  const sub = path.join(folder, 'reply');
  await mkdir(path.join(sub, 'shots'), { recursive: true });
  await writeFile(path.join(sub, 'shots', 'page.png'), 'png!');
  await writeFile(path.join(sub, 'shots', 'unshown.png'), 'png!');
  await writeFile(path.join(sub, 'shots', 'token-screen.png'), 'png!');
  await writeFile(path.join(sub, 'notes.txt'), 'notes');
  await writeFile(path.join(root, 'outside.png'), 'png!');
  const doc = path.join(sub, 'email.md');
  await writeFile(doc, [
    '# Reply',
    '![The package page](shots/page.png)',
    '![Outside](../../outside.png "far away")',
    '![A token](shots/token-screen.png)',
    '![Notes](notes.txt)',
  ].join('\n'));
  return { folder, sub, doc };
}

test("a picture a linked markdown file embeds is served, its path read from that markdown file's own folder", async () => {
  const { folder, sub, doc } = await reportWithPictures();
  const picture = await pictureIn(doc, 'shots/page.png', folder);
  assert.equal(picture.path, path.join(await realpath(sub), 'shots', 'page.png'));
  assert.equal(picture.kind, 'image');
});

test("a picture the markdown file doesn't embed is refused, even in the same folder as it", async () => {
  const { folder, doc } = await reportWithPictures();
  await assert.rejects(pictureIn(doc, 'shots/unshown.png', folder), /doesn't show/);
});

test("a picture the markdown file embeds is still refused outside the agent's folder, or with a name that looks like it holds secrets", async () => {
  const { folder, doc } = await reportWithPictures();
  await assert.rejects(pictureIn(doc, '../../outside.png', folder), /outside/);
  await assert.rejects(pictureIn(doc, 'shots/token-screen.png', folder), /secret/);
});

test('only pictures are served for a markdown file: another kind of file it embeds with ![…](…) is refused', async () => {
  const { folder, doc } = await reportWithPictures();
  await assert.rejects(pictureIn(doc, 'notes.txt', folder), /only its pictures/i);
});

test("the pictures a markdown file shows, for its live page to follow, are the ones the board could serve for it, there yet or not", async () => {
  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), 'board-pictures-')));
  await mkdir(path.join(folder, 'docs'));
  const doc = path.join(folder, 'docs', 'notes.md');
  await writeFile(doc, [
    '![a](shots/a.png) ![a again](shots/a.png) ![later](later.jpg) ![spaced](<shots/the page.png>)',
    '![web](https://example.com/x.png) ![svg](d.svg) ![out](/etc/x.png) ![key](secrets/k.png)',
    '[not a picture](shots/b.png)',
  ].join('\n'));
  assert.deepEqual(await picturesIn(doc, folder), [
    path.join(folder, 'docs', 'shots', 'a.png'), path.join(folder, 'docs', 'later.jpg'), path.join(folder, 'docs', 'shots', 'the page.png'),
  ]);
  assert.deepEqual(await picturesIn(path.join(folder, 'gone.md'), folder), []);
});

const link = (href, at) => ({ label: href.split('/').pop(), href, at });

test('links an agent gave are kept newest first, once each, with when it last gave them', () => {
  assert.deepEqual(newestLinks([link('/w/a.md', 1), link('/w/b.md', 3), link('/w/a.md', 5)]), [link('/w/a.md', 5), link('/w/b.md', 3)]);
});

test("a link the end of the conversation no longer has is still known, for as long as the agent's conversation lasts", () => {
  let known = rememberLinks(undefined, [link('/w/notes.md', 1)], '/t/one.jsonl');
  known = rememberLinks(known, [link('/w/report.md', 2)], '/t/one.jsonl');
  assert.deepEqual(known.links, [link('/w/report.md', 2), link('/w/notes.md', 1)]);
  // Giving it again moves it up.
  known = rememberLinks(known, [link('/w/notes.md', 3)], '/t/one.jsonl');
  assert.deepEqual(known.links, [link('/w/notes.md', 3), link('/w/report.md', 2)]);
});

test('a new conversation in the same terminal (/clear, a restart) starts with only its own links', () => {
  const known = rememberLinks(rememberLinks(undefined, [link('/w/notes.md', 1)], '/t/one.jsonl'), [link('/w/plan.md', 2)], '/t/two.jsonl');
  assert.deepEqual(known, { links: [link('/w/plan.md', 2)], conversation: '/t/two.jsonl' });
});

test("when the board can't tell which conversation the links are from, it keeps what it knows and adds them", () => {
  const known = rememberLinks({ links: [link('/w/notes.md', 1)], conversation: '/t/one.jsonl', app: 'claude-code' }, [link('/w/screen.md', 2)]);
  assert.deepEqual(known, { links: [link('/w/screen.md', 2), link('/w/notes.md', 1)], conversation: '/t/one.jsonl', app: 'claude-code' });
  // An agent with no conversation file at all, read off its screen.
  assert.deepEqual(rememberLinks(rememberLinks(undefined, [link('/w/a.md', 1)]), [link('/w/b.md', 2)]).links, [link('/w/b.md', 2), link('/w/a.md', 1)]);
});
