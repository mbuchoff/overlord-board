// A fresh editor ignores drafts left for a day. Its cutoff is fixed while it
// stays open, so aging a stored draft cannot empty the editor under the user.
const LEGACY = 'overlord-board.drafts';
const EDITABLE = 'overlord-board.draft.';
const PENDING = 'overlord-board.pending-draft.';
const USED = 'overlord-board.used-draft.';
const KEEP_MS = 24 * 3600_000;
const listeners = new Set();
const notify = () => listeners.forEach((listener) => listener());

const keyFor = (to) => EDITABLE + encodeURIComponent(to);
const usedFor = (to, revision) => USED + encodeURIComponent(to) + ':' + revision;
const entries = (storage, prefix) => Array.from({ length: storage.length }, (_, i) => storage.key(i))
  .filter((key) => key?.startsWith(prefix));

function read(storage, key) {
  try {
    return JSON.parse(storage.getItem(key));
  } catch {
    return null;
  }
}

export function subscribeDrafts(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function draftStore(storage) {
  const legacy = (to) => {
    const old = read(storage, LEGACY) ?? {};
    return Object.hasOwn(old, to) ? old[to] : null;
  };
  const entry = (to) => read(storage, keyFor(to)) ?? legacy(to);
  const visible = (to, openedAt) => {
    const draft = entry(to);
    const revision = draft?.revision ?? `old-${draft?.at}`;
    const recovered = entries(storage, PENDING).flatMap((key) => {
      const request = read(storage, key);
      return request?.to === to && request.recovered && !draft?.includes?.includes(key) ? [{ key, ...request }] : [];
    }).sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
    const showDraft = draft?.text && openedAt - draft.at < KEEP_MS &&
      storage.getItem(usedFor(to, revision)) == null && !recovered.some((request) => request.revision?.id === revision);
    const parts = recovered.map((request) => request.text);
    if (showDraft) parts.push(draft.text);
    return {
      text: parts.join('\n'),
      revision: showDraft ? { id: revision, at: draft.at } : null,
      recovered: recovered.map((request) => request.key),
      unconfirmed: recovered.some((request) => request.recovered === 'unconfirmed') ||
        Boolean(showDraft && draft.unconfirmed),
    };
  };
  const discardCopies = (saved) => {
    for (const key of saved.recovered) storage.removeItem(key);
  };
  return {
    get(to, now = Date.now()) {
      return visible(to, now).text;
    },
    snapshot(to, openedAt = Date.now()) {
      return JSON.stringify(visible(to, openedAt));
    },
    set(to, text, now = Date.now(), saved = { recovered: [] }) {
      storage.setItem(keyFor(to), JSON.stringify({
        text, at: now, revision: crypto.randomUUID(),
        ...(saved.recovered.length && { includes: saved.recovered }),
        ...(text && saved.unconfirmed && { unconfirmed: true }),
      }));
      discardCopies(saved);
      notify();
    },
    consume(to, saved) {
      if (saved.revision) storage.setItem(usedFor(to, saved.revision.id), String(saved.revision.at));
      discardCopies(saved);
      notify();
    },
    clean(to, now = Date.now()) {
      const key = keyFor(to);
      const draft = read(storage, key);
      const previous = legacy(to);
      if (previous && now - previous.at < KEEP_MS) return;
      if (draft && (!draft.text || now - draft.at >= KEEP_MS)) storage.removeItem(key);
      for (const used of entries(storage, USED + encodeURIComponent(to) + ':')) {
        if (now - Number(storage.getItem(used)) >= KEEP_MS) storage.removeItem(used);
      }
    },
  };
}

export const drafts = draftStore(typeof localStorage === 'undefined'
  ? { getItem: () => null, setItem: () => {} }
  : localStorage);

// Only collect drafts for recipients without an open editor. A page holding
// an old draft stays free to edit or send its exact displayed revision.
export function keepDraftOpen(to) {
  let release;
  const untilClose = new Promise((done) => { release = done; });
  navigator.locks.request(keyFor(to), { mode: 'shared' }, () => untilClose).catch(() => {});
  for (const key of entries(localStorage, EDITABLE)) {
    if (key === keyFor(to)) continue;
    const draft = read(localStorage, key);
    if (draft?.text && Date.now() - draft.at < KEEP_MS) continue;
    navigator.locks.request(key, { ifAvailable: true }, (lock) => {
      if (lock) drafts.clean(decodeURIComponent(key.slice(EDITABLE.length)));
    }).catch(() => {});
  }
  return release;
}

export function draftDeliveries(editable, storage, locks) {
  const active = new Set();

  return {
    sending: (to) => active.has(to),
    async start(to, saved) {
      if (active.has(to)) return null;
      active.add(to);
      notify();
      const id = crypto.randomUUID();
      const key = PENDING + id;
      let release;
      const request = { to, text: saved.text, revision: saved.revision, at: Date.now() };
      try {
        // Publish the copy before consuming any part of the displayed draft.
        // Closing the sender releases the lock and leaves that exact copy.
        await new Promise((ready, reject) => {
          locks.request(key, () => new Promise((unlock) => { release = unlock; ready(); })).catch(reject);
        });
        storage.setItem(key, JSON.stringify(request));
        editable.consume(to, saved);
      } catch (error) {
        release?.();
        active.delete(to);
        notify();
        throw error;
      }
      return {
        id,
        finish(delivered) {
          try {
            if (delivered) storage.removeItem(key);
            else storage.setItem(key, JSON.stringify({ ...request, recovered: saved.unconfirmed ? 'unconfirmed' : 'failed' }));
          } finally {
            release();
            active.delete(to);
            notify();
          }
        },
      };
    },
    async recover(to) {
      const keys = entries(storage, PENDING).filter((key) => {
        const request = read(storage, key);
        return request?.to === to && !request.recovered;
      });
      for (const key of keys) {
        await locks.request(key, () => {
          const request = read(storage, key);
          if (!request || request.recovered) return;
          // The original page may have closed before it hid the revision.
          // Store the recovered copy first. If this tab saw stale storage
          // after delivery, it can only offer the text with a warning.
          storage.setItem(key, JSON.stringify({ ...request, recovered: 'unconfirmed' }));
          editable.consume(to, { revision: request.revision, recovered: [] });
        });
      }
    },
  };
}

export const pendingDrafts = typeof window === 'undefined' ? null
  : draftDeliveries(drafts, localStorage, navigator.locks);

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key == null || event.key === LEGACY ||
        [EDITABLE, PENDING, USED].some((prefix) => event.key.startsWith(prefix))) notify();
  });
}

// The draft key for a message to `address`, or to the overlord without one.
export const draftKey = (address) => address ?? 'overlord';

// The draft key for an answer typed to the prompt an agent waits on.
export const answerDraftKey = (address, signature) => `${address}?${signature}`;
