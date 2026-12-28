import { useSyncExternalStore } from 'react';

// One of the board's settings, kept in this browser: every part of the page
// that uses it, and every open board tab, follows a change at once. A browser
// that won't store it keeps the change until the page reloads.
export function setting(key, fallback) {
  const listeners = new Set();
  let unstored = null;
  const read = () => {
    try {
      return localStorage.getItem(key) ?? unstored ?? fallback;
    } catch {
      return unstored ?? fallback;
    }
  };
  const set = (value) => {
    unstored = value;
    try {
      localStorage.setItem(key, value);
    } catch {
      // Kept in `unstored` instead.
    }
    listeners.forEach((listener) => listener());
  };
  const subscribe = (listener) => {
    listeners.add(listener);
    const fromOtherTab = (event) => event.key === key && listener();
    window.addEventListener('storage', fromOtherTab);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', fromOtherTab);
    };
  };
  return { use: () => useSyncExternalStore(subscribe, read, () => fallback), set };
}
