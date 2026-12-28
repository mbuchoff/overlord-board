// Text the user wants an agent to have without it going through the
// conversation, such as a password: kept in a file only this Mac's user can
// read, in the agent's own folder, under .secrets, where git ignores it. It
// belongs to the conversation it was sent to and is deleted when that ends, or
// after a week if that comes first. The message names only the file.
//
// The board keeps no text itself, only a record of each folder it made for
// one, so it can still delete them once the fleet is gone from the roster.
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const SECURE_LIMIT = 1024 * 1024;
export const SECURE_KEEP_MS = 7 * 24 * 3600_000;
export const SECURE_GRACE_MS = 120_000;
const IGNORE = '.gitignore';

// Where an agent's texts go in its `folder`. The board never serves files from
// a folder with this name (secretLooking in artifacts.mjs).
export const secureDir = (folder) => path.join(folder, '.secrets');

// The records: a file for each conversation's folder of texts, holding only
// that folder's path.
export const secureRecordsDir = () => process.env.OVERLORD_SECURE_RECORDS_DIR
  || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'robot-overlord', 'secure-folders');
const recordName = (folder) => createHash('sha256').update(folder).digest('hex').slice(0, 32);

// The file name for text the user called `label`: plain enough to use in a
// shell unquoted, and never used twice, so an old message can't come to point
// at newer text.
export function secureName(label) {
  const slug = String(label ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '');
  return `${slug || 'secure-text'}-${randomBytes(4).toString('hex')}.txt`;
}

// Save `source` (chunks: Buffers, or a request) exactly as it is, in a new
// file for `owner` (ownerName) in the agent's folder `home`, and record where
// in `records`. Refuses empty text and text past `limit` bytes before anything
// is written. Gives { path }.
export async function saveSecure(records, home, owner, label, source, { limit = SECURE_LIMIT } = {}) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of source) {
    bytes += chunk.length;
    if (bytes > limit) throw Object.assign(new Error('That text is too long to save here: upload it as a file instead.'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks);
  if (!text.toString('utf8').trim()) throw Object.assign(new Error('Paste the text first.'), { status: 400 });
  // .secrets may be the user's own, with other files in it: only the owner's
  // folder is the board's to protect, ignore and delete.
  const folder = path.join(secureDir(home), owner);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  await writeFile(path.join(folder, IGNORE), '*\n', { mode: 0o600 });
  // Recorded before the text is there, so none is left that nothing deletes.
  await mkdir(records, { recursive: true, mode: 0o700 });
  await writeFile(path.join(records, recordName(folder)), folder, { mode: 0o600 });
  const file = path.join(folder, secureName(label));
  await writeFile(file, text, { flag: 'wx', mode: 0o600 });
  return { path: file };
}

// Each conversation's texts are in a folder of its own, named after the
// agent's address and its session ("t7.<session id>"), or the address alone
// when its session isn't known.
export function ownerName(address, session) {
  if (!/^[A-Za-z0-9_-]+$/.test(address)) throw new Error(`not a terminal on this Mac: ${address}`);
  return session && /^[A-Za-z0-9_-]+$/.test(session) ? `${address}.${session}` : address;
}

// Delete the texts of every conversation that has ended, and any text older
// than `keep`, in the folders that `records` names and nowhere else.
// `isLive({ address, session })` says whether a conversation is still open, or
// suspended to come back. One counts as ended only once it has been gone for
// `grace`, so a resume or a restart in between loses nothing; `missing` (a Map
// the caller keeps) holds since when each has been gone. Gives how many
// conversations' and old texts went.
export async function sweepSecure(records, { isLive, missing, now = Date.now(), keep = SECURE_KEEP_MS, grace = SECURE_GRACE_MS }) {
  const gone = { ended: 0, old: 0 };
  const names = await readdir(records).catch(() => []);
  for (const name of missing.keys()) if (!names.includes(name)) missing.delete(name);
  for (const name of names) {
    const record = path.join(records, name);
    const folder = await readFile(record, 'utf8').catch(() => '');
    // Deleting goes by what the record says, so one that isn't whole is left.
    if (name !== recordName(folder)) continue;
    const [address, session = null] = path.basename(folder).split('.');
    if (await isLive({ address, session })) {
      missing.delete(name);
    } else {
      if (!missing.has(name)) missing.set(name, now);
      if (now - missing.get(name) >= grace) {
        await rm(folder, { recursive: true, force: true });
        // .secrets too, unless something else is in it.
        await rmdir(path.dirname(folder)).catch(() => {});
        await rm(record, { force: true });
        missing.delete(name);
        gone.ended += 1;
        continue;
      }
    }
    gone.old += await dropOld(folder, now - keep);
  }
  return gone;
}

// Delete the texts in `folder` saved before `before` (ms).
async function dropOld(folder, before) {
  let dropped = 0;
  for (const name of await readdir(folder).catch(() => [])) {
    if (name === IGNORE) continue;
    const file = path.join(folder, name);
    try {
      if ((await stat(file)).mtimeMs > before) continue;
      await unlink(file);
      dropped += 1;
    } catch {
      // already gone
    }
  }
  return dropped;
}
