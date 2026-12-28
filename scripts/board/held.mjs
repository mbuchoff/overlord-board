// Files attached to the New fleet form. The fleet's folder isn't there until
// it starts, so the board holds each file until then, in a folder of its own
// named by a random id, which is all the page knows it by. Starting the fleet
// (or making a scheduled job with a chat of its own) copies them into its
// folder, and the task says where each one is. Files never used are deleted.
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { saveUpload } from './upload.mjs';

// Longer than the form keeps its draft (drafts.js: a day after its last change).
export const HELD_KEEP_MS = 7 * 24 * 3600_000;
const ID = /^[0-9a-f]{32}$/;
const MAX_FILES = 50;

export const heldDir = () => process.env.OVERLORD_HELD_FILES_DIR
  || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'robot-overlord', 'new-fleet-files');

// Hold `source` (chunks: Buffers, or a request) as `name`. Gives { id, name, bytes }.
export async function holdFile(dir, name, source, { limit }) {
  const id = randomBytes(16).toString('hex');
  const folder = path.join(dir, id);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  try {
    const { bytes } = await saveUpload(folder, name, source, { limit });
    return { id, name, bytes };
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

// The held files with these ids, as { id, name, path }. Throws, with a message
// for the form, if one isn't there.
export async function heldFiles(dir, ids = []) {
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && ID.test(id))) throw new Error("Those aren't files attached here.");
  if (ids.length > MAX_FILES) throw new Error(`Attach at most ${MAX_FILES} files.`);
  return Promise.all([...new Set(ids)].map(async (id) => {
    const [name] = await readdir(path.join(dir, id)).catch(() => []);
    if (!name) throw new Error("An attached file isn't kept any more: remove it and attach it again.");
    return { id, name, path: path.join(dir, id, name) };
  }));
}

// Copy held files into `folder`, never over a file already there (name-2,
// name-3… instead). Gives their new paths. They stay held, so a start that
// fails can be tried again.
export async function placeHeld(files, folder) {
  const placed = [];
  for (const file of files) {
    const { name, ext } = path.parse(file.name);
    for (let n = 1; ; n += 1) {
      const target = path.join(folder, n === 1 ? file.name : `${name}-${n}${ext}`);
      try {
        await copyFile(file.path, target, constants.COPYFILE_EXCL);
        placed.push(target);
        break;
      } catch (error) {
        if (error.code !== 'EEXIST' || n >= 1000) throw error;
      }
    }
  }
  return placed;
}

export async function dropHeld(dir, files) {
  await Promise.all(files.map((file) => rm(path.join(dir, file.id), { recursive: true, force: true })));
}

// Delete files held longer than `keep`: attached, then never used.
export async function sweepHeld(dir, { now = Date.now(), keep = HELD_KEEP_MS } = {}) {
  for (const id of await readdir(dir).catch(() => [])) {
    if (!ID.test(id)) continue;
    const folder = path.join(dir, id);
    const at = await stat(folder).then((s) => s.mtimeMs, () => now);
    if (now - at > keep) await rm(folder, { recursive: true, force: true });
  }
}

// `text` with a line for each attached file, as a message box adds them.
export const withFiles = (text, paths) => [text, paths.map((file) => `Attached file: ${file}`).join('\n')].filter(Boolean).join('\n\n');
