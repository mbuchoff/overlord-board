// Files the user uploads from the board into an agent's folder, so the agent
// can read them: saved under the name they had, never over a file already
// there.
import { open, unlink } from 'node:fs/promises';
import path from 'node:path';

const MAX_NAME = 120;

// A safe file name for an upload called `raw`: its last part only, without
// characters a file name can't hold, not hidden, at most 120 characters with
// its extension kept.
export function uploadName(raw) {
  let name = String(raw ?? '').split(/[/\\]/).pop();
  name = name.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
  name = name.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
  if (!name) return 'upload';
  if (name.length > MAX_NAME) {
    const ext = path.extname(name).slice(0, 20);
    name = `${name.slice(0, MAX_NAME - ext.length).trimEnd()}${ext}`;
  }
  return name;
}

// Save `source` (chunks: Buffers, or a request) as `name` in `dir`, or as
// name-2, name-3… when that's taken. Refuses, leaving nothing, past `limit`
// bytes. Gives { path, name, bytes }.
export async function saveUpload(dir, name, source, { limit }) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let file;
  let target;
  for (let n = 1; !file; n += 1) {
    target = path.join(dir, n === 1 ? name : `${stem}-${n}${ext}`);
    try {
      file = await open(target, 'wx');
    } catch (error) {
      if (error.code !== 'EEXIST' || n >= 1000) throw error;
    }
  }
  let bytes = 0;
  try {
    for await (const chunk of source) {
      bytes += chunk.length;
      if (bytes > limit) throw Object.assign(new Error(`That file is larger than ${Math.round(limit / 1024 / 1024)} MB.`), { status: 413 });
      await file.write(chunk);
    }
    await file.close();
  } catch (error) {
    await file.close().catch(() => {});
    await unlink(target).catch(() => {});
    throw error;
  }
  return { path: target, name: path.basename(target), bytes };
}
