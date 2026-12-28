import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn, dialogClass } from '@/lib/utils';
import { fleetName, post } from './format.js';

const WHY = {
  'in the tab': 'in its tab',
  'hidden worker of the tab': 'a worker it started',
  'runs in the ticket workspace': 'running in its ticket folder',
};

// The button that closes a fleet, wherever the fleet is shown (its row, its
// page, its focus-mode entry): an ×, or with `label` an × and those words.
// It opens the "Are you sure?" box below. Your own fleet has none.
export function CloseFleetButton({ fleet, onCloseFleet, label = null, size = label ? 'sm' : 'icon-sm', className }) {
  if (!fleet.id || fleet.overlord) return null;
  return (
    <Button
      variant="ghost"
      size={size}
      className={cn('x text-muted-foreground hover:text-destructive', className)}
      aria-label={label ? undefined : `Close ${fleetName(fleet)}`}
      title="Close this fleet"
      onClick={() => onCloseFleet(fleet)}
    >
      <X />{label}
    </Button>
  );
}

// "Are you sure?" before closing a fleet. It lists what closing would end,
// from the takedown plan the overlord checks too, and "Close it" ends only
// that. Nothing that's working or waiting on the user is closed from here.
export function CloseDialog({ fleet, onClose, onClosed }) {
  const dialog = useRef(null);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const address = fleet?.agents[0]?.address;

  useEffect(() => {
    const d = dialog.current;
    if (fleet && !d.open) {
      setPlan(null);
      setError(null);
      setBusy(false);
      // "Close it" is disabled until the plan arrives, so Cancel has the focus.
      d.showModal();
      fetch(`/api/close-plan?address=${encodeURIComponent(address)}`)
        .then(async (response) => {
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(body.error || `The board said ${response.status}.`);
          setPlan(body);
        })
        .catch((e) => setError(e.message));
    } else if (!fleet && d.open) {
      d.close();
    }
  }, [fleet]);

  async function close() {
    setBusy(true);
    setError(null);
    try {
      await post('/api/close', { address, expect: plan.items });
      onClosed?.(fleet);
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const name = fleet ? fleetName(fleet) : '';
  const blocked = plan?.busy.length > 0;
  return (
    <dialog ref={dialog} onClose={onClose} className={dialogClass}>
      {fleet && (
        <>
          <h2 className="text-lg font-semibold">Close "{name}"?</h2>
          {!plan && !error && <p className="mt-2 text-sm text-muted-foreground">Checking what it would end…</p>}
          {plan && (
            <>
              <p className="mt-2 text-sm text-muted-foreground">This ends:</p>
              <ul className="my-2 grid list-disc gap-1 pl-5 text-sm">
                {plan.end.map((e) => (
                  <li key={e.address}>
                    <span className="font-mono">{e.address}</span> {[e.name, e.app].filter(Boolean).join(' · ')}{' '}
                    <span className="text-muted-foreground">{WHY[e.why] ?? e.why}{e.state === 'working' || e.state === 'blocked' ? `, ${e.state}` : ''}</span>
                  </li>
                ))}
                {plan.containers.map((c) => <li key={c}>Docker container <span className="font-mono">{c}</span></li>)}
              </ul>
              <p className="text-sm text-muted-foreground">Its files, branches and pull requests stay.</p>
              {fleet.jobs?.filter((job) => job.state === 'on').map((job) => (
                <p key={job.id} className="mt-2 text-sm text-muted-foreground">The scheduled job “{job.name}” runs in this chat and opens it again for its next run. Pause or delete the job to stop that.</p>
              ))}
              {blocked && (
                <p className="mt-2 text-sm text-destructive">
                  {plan.busy.join(', ')} {plan.busy.length === 1 ? 'is' : 'are'} working or waiting on you, so it can't be closed from here. Stop it in its tab first, or ask the overlord.
                </p>
              )}
            </>
          )}
          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
          <div className="mt-5 flex justify-between gap-2">
            <Button variant="destructive" disabled={!plan || blocked || busy} onClick={close}>
              {busy ? 'Closing…' : 'Close it'}
            </Button>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
          </div>
        </>
      )}
    </dialog>
  );
}
