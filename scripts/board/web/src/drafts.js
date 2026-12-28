// What the user has typed into a message box and not sent, kept in this
// browser per recipient (an agent's address, or "overlord"), so a reload or a
// box that's rebuilt doesn't lose it. A draft left for a day is dropped.
const KEY = 'overlord-board.drafts';
const KEEP_MS = 24 * 3600_000;

export function draftStore(storage) {
  const all = () => {
    try {
      return JSON.parse(storage.getItem(KEY)) ?? {};
    } catch {
      return {};
    }
  };
  return {
    get(to, now = Date.now()) {
      const draft = all()[to];
      return draft && now - draft.at < KEEP_MS ? draft.text : '';
    },
    set(to, text, now = Date.now()) {
      const kept = Object.fromEntries(Object.entries(all()).filter(([key, d]) => key !== to && now - d.at < KEEP_MS));
      if (text) kept[to] = { text, at: now };
      storage.setItem(KEY, JSON.stringify(kept));
    },
  };
}

export const drafts = draftStore(typeof localStorage === 'undefined'
  ? { getItem: () => null, setItem: () => {} }
  : localStorage);

// The draft key for a message to `address`, or to the overlord without one.
export const draftKey = (address) => address ?? 'overlord';

// The draft key for an answer typed to the prompt an agent waits on: its own,
// so it's neither mixed with a message to that agent nor offered for the next prompt.
export const answerDraftKey = (address, signature) => `${address}?${signature}`;
