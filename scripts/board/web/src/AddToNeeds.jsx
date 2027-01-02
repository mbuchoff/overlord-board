import { BellDot, BellPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';

// Puts a fleet on "Needs you", to come back to, until the user presses "Got
// it" or replies there. A snoozed fleet stays off the list until it wakes, and
// a suspended one has no agent running to come back to. On the fleet's page
// it's a labelled button; in the Fleets table, a bell by the fleet's name.
// Pressed again, it takes the fleet off, as "Got it" does (`canTakeOff`); one
// that's blocked or failed stays until its agent moves on.
export function AddToNeeds({ fleet, name, inNeeds, canTakeOff, nothingRunning, onAdd, onRemove, compact = false }) {
  if (!onAdd || !fleet.id || fleet.suspended || !fleet.agents.length) return null;
  const snoozed = Boolean(fleet.snooze);
  const inTitle = canTakeOff
    ? 'In "Needs you". Press to take it off, like Got it.'
    : nothingRunning
      ? 'In "Needs you". Reply, snooze or close the fleet to take it off.'
      : 'In "Needs you" until its agent is no longer blocked or failed';
  if (compact) {
    if (snoozed) return null;
    if (inNeeds && canTakeOff) {
      return (
        <Button variant="ghost" size="icon-xs" className="add-need shrink-0 text-warning hover:text-warning" aria-label={`Take ${name ?? 'this fleet'} off Needs you`} title={inTitle} onClick={() => onRemove(fleet)}>
          <BellDot />
        </Button>
      );
    }
    return inNeeds ? (
      <span className="add-need inline-flex size-6 shrink-0 items-center justify-center text-warning" title={inTitle} aria-label={inTitle} role="img">
        <BellDot className="size-3.5" />
      </span>
    ) : (
      <Button variant="ghost" size="icon-xs" className="add-need shrink-0 text-muted-foreground/60 hover:text-foreground" aria-label={`Add ${name ?? 'this fleet'} to Needs you`} title={'Add to "Needs you": it stays there until you press this again or Got it, or reply'} onClick={() => onAdd(fleet)}>
        <BellPlus />
      </Button>
    );
  }
  if (inNeeds) {
    return (
      <span title={inTitle}>
        <Button size="sm" variant="outline" className="add-need" disabled={!canTakeOff} onClick={() => onRemove(fleet)}><BellDot className="text-warning" />{canTakeOff ? 'Take off Needs you' : 'In Needs you'}</Button>
      </span>
    );
  }
  return (
    <span title={snoozed ? 'A snoozed fleet stays off "Needs you". Wake it first.' : 'Keep it on "Needs you" until you press this again or Got it, or reply there'}>
      <Button size="sm" variant="outline" className="add-need" disabled={snoozed} onClick={() => onAdd(fleet)}><BellPlus />Add to Needs you</Button>
    </span>
  );
}
