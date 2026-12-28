import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn, fieldClass } from '@/lib/utils';
import { fleetName } from './FleetTable.jsx';
import { post } from './format.js';

// Rename a fleet: its tab in Herdr takes the new name, and a snoozed fleet
// stays snoozed until the same time. The box stays open, saving, until the
// board shows the new name, so the old one doesn't flash back.
export function RenameForm({ fleet, onDone, className }) {
  const [name, setName] = useState(() => fleetName(fleet));
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState(null);
  const current = fleetName(fleet);
  useEffect(() => {
    if (saved == null) return undefined;
    if (current === saved) {
      onDone();
      return undefined;
    }
    const giveUp = setTimeout(onDone, 15_000);
    return () => clearTimeout(giveUp);
  }, [saved, current, onDone]);

  const save = async (event) => {
    event.preventDefault();
    const next = name.trim();
    if (!next || next === current) {
      onDone();
      return;
    }
    setError(null);
    setSaved(next);
    try {
      await post('/api/rename', { address: fleet.agents[0].address, name: next });
    } catch (e) {
      setSaved(null);
      setError(e.message);
    }
  };
  const busy = saved != null;
  return (
    <form className={cn('grid gap-1.5', className)} onSubmit={save} onClick={(e) => e.stopPropagation()}>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <input
          autoFocus
          aria-label="Fleet name"
          className={cn(fieldClass, 'h-8 min-w-40 flex-1 font-medium')}
          value={name}
          maxLength={80}
          disabled={busy}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            // Enter saves a name, and so does ⌘ Enter, which sends everywhere else.
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              save(e);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onDone();
            }
          }}
        />
        <Button type="submit" size="sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onDone()}>Cancel</Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </form>
  );
}
