import { useEffect, useState } from 'react';

const KEY = 'overlord-board.view';
const DEFAULTS = { collapsed: true, flipped: [] };

// Which rows are collapsed: all of them or none, except the ones the user
// flipped one at a time. Kept in this browser so it lasts through reloads.
export function useView() {
  const [view, setView] = useState(() => {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    } catch {
      return DEFAULTS;
    }
  });
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(view)), [view]);
  return {
    allCollapsed: view.collapsed && view.flipped.length === 0,
    allExpanded: !view.collapsed && view.flipped.length === 0,
    isCollapsed: (key) => view.collapsed !== view.flipped.includes(key),
    toggle: (key) =>
      setView((v) => ({ ...v, flipped: v.flipped.includes(key) ? v.flipped.filter((k) => k !== key) : [...v.flipped, key] })),
    setAll: (collapsed) => setView({ collapsed, flipped: [] }),
  };
}
