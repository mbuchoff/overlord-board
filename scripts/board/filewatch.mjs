// Watch one file for the board's file page, so the page can show each change
// as it's saved.
import { watch } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

// What a file is now, to tell when it changed: its modification time, size
// and inode (an editor that saves by writing a new file and renaming it over
// the old one changes the inode), or 'gone'.
export async function fileSignature(file) {
  try {
    const info = await stat(file);
    return `${info.mtimeMs}:${info.size}:${info.ino}`;
  } catch {
    return 'gone';
  }
}

// Call onChange() each time `file` changes, is replaced, goes or comes back.
// It watches the file's folder rather than the file, so a save that replaces
// the file is still seen, waits `settleMs` for a save to finish, and checks
// every `pollMs` too, for changes the folder watch misses. Returns stop().
export function watchFileChanges(file, onChange, { settleMs = 150, pollMs = 3000 } = {}) {
  let stopped = false;
  let settle = null;
  let checking = Promise.resolve();
  const name = path.basename(file);
  const ready = fileSignature(file);
  let last;
  const check = () => {
    checking = checking.then(async () => {
      last ??= await ready;
      const now = await fileSignature(file);
      if (stopped || now === last) return;
      last = now;
      onChange();
    });
    return checking;
  };
  const soon = () => {
    clearTimeout(settle);
    settle = setTimeout(check, settleMs);
  };
  let watcher = null;
  try {
    watcher = watch(path.dirname(file), (event, changed) => {
      if (!changed || changed === name) soon();
    });
    watcher.on('error', () => watcher?.close());
  } catch {
    // The folder can't be watched: the poll still sees changes.
  }
  const poll = setInterval(check, pollMs);
  return () => {
    stopped = true;
    clearTimeout(settle);
    clearInterval(poll);
    watcher?.close();
  };
}

// Call onChange() each time a markdown file changes or one of the pictures
// it shows does: `picturesOf()` lists them, and is asked again whenever the
// file changes, since an edit can show different pictures. Returns stop().
export function watchDocument(doc, picturesOf, onChange, options = {}) {
  let stopped = false;
  const pictures = new Map();
  const follow = async () => {
    const now = new Set(await picturesOf().catch(() => []));
    if (stopped) return;
    for (const [picture, stop] of pictures) {
      if (!now.has(picture)) {
        stop();
        pictures.delete(picture);
      }
    }
    for (const picture of now) {
      if (!pictures.has(picture) && picture !== doc) pictures.set(picture, watchFileChanges(picture, onChange, options));
    }
  };
  const ready = follow();
  const stopDoc = watchFileChanges(doc, async () => {
    await follow();
    if (!stopped) onChange();
  }, options);
  return Object.assign(() => {
    stopped = true;
    stopDoc();
    for (const stop of pictures.values()) stop();
    pictures.clear();
  }, { ready });
}
