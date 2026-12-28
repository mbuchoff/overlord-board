// What the page has sent and not heard back about yet, for the spinner in the
// top bar, and the last request sent in the background that failed: its card
// is already gone, so the bar is where the user learns of it.
let state = { running: [], failed: null };
const listeners = new Set();

function set(next) {
  state = next;
  for (const listener of listeners) listener();
}

export const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const activity = () => state;

// Run `work`, a request, showing `label` in the bar until it's answered.
export async function track(label, work, { background = false } = {}) {
  const job = { label };
  set({ ...state, running: [...state.running, job] });
  try {
    return await work();
  } catch (error) {
    if (background) set({ ...state, failed: { label, message: error.message } });
    throw error;
  } finally {
    set({ ...state, running: state.running.filter((j) => j !== job) });
  }
}

export const dismissFailure = () => set({ ...state, failed: null });
