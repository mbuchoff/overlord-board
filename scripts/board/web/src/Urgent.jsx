import { useCallback, useEffect, useState } from 'react';
import { Siren } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { canRename, fleetName, post } from './format.js';

// Marks a fleet urgent, or takes the mark off: once its agent is ready for the
// user, focus mode switches to it at once. Not for the overlord's fleet, nor a
// suspended one, which has no agent running to mark. On the fleet's page it's
// a labelled button; by a fleet's name, a siren, red while it's urgent.
export function UrgentToggle({ fleet, onUrgent, compact = false }) {
  if (!onUrgent || !canRename(fleet)) return null;
  const on = Boolean(fleet.urgent);
  const title = on
    ? 'Urgent: focus mode switches to it as soon as it needs you. Press to take the mark off.'
    : 'Mark as urgent: focus mode switches to it as soon as it needs you, whatever you\'re on';
  return (
    <Button
      variant={compact ? 'ghost' : 'outline'}
      size={compact ? 'icon-xs' : 'sm'}
      className={cn('urgent-toggle shrink-0', on ? 'text-destructive hover:text-destructive' : compact && 'text-muted-foreground/60 hover:text-foreground')}
      aria-label={`Mark ${fleetName(fleet)} as urgent`}
      aria-pressed={on}
      title={title}
      onClick={() => onUrgent(fleet, !on)}
    >
      <Siren />{!compact && (on ? 'Urgent' : 'Mark as urgent')}
    </Button>
  );
}

// A mark for an urgent fleet where it can't be changed.
export function UrgentMark({ fleet }) {
  if (!fleet.urgent) return null;
  return <Siren className="urgent-mark size-4 shrink-0 text-destructive" role="img" aria-label="Urgent" />;
}

// A mark shows at once; the board's own word replaces it when it arrives. A
// request that fails takes it back, and the top bar says so.
const CONFIRM_MS = 15_000;
export function useUrgent(fleets) {
  // Fleet id to whether the user just marked it urgent or not.
  const [pending, setPending] = useState({});
  const drop = useCallback((id) => setPending(({ [id]: _, ...rest }) => rest), []);
  useEffect(() => {
    for (const fleet of fleets) if (fleet.id in pending && pending[fleet.id] === Boolean(fleet.urgent)) drop(fleet.id);
  }, [fleets, pending, drop]);
  useEffect(() => {
    if (!Object.keys(pending).length) return undefined;
    const timer = setTimeout(() => setPending({}), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [pending]);
  const mark = useCallback((fleet, urgent) => {
    setPending((old) => ({ ...old, [fleet.id]: urgent }));
    post('/api/urgent', { address: fleet.agents[0].address, urgent }, { background: true }).catch(() => drop(fleet.id));
  }, [drop]);
  return { fleets: fleets.map((f) => (f.id in pending ? { ...f, urgent: pending[f.id] } : f)), mark };
}
