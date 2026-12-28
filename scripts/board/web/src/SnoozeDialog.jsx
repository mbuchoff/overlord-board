import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn, dialogClass, fieldClass } from '@/lib/utils';
import { daysToMonday, localMinute, nineAm, post, snoozedUntil } from './format.js';

// "Close it while snoozed": suspend the fleet instead, so its agents end now
// and their conversations reopen when it wakes. Only a quiet fleet of Claude
// and Codex leads can be; the server checks again.
function SuspendChoice({ fleet, checked, onChange }) {
  const leads = fleet.agents;
  const why = leads.some((a) => a.app !== 'claude-code' && a.app !== 'codex')
    ? 'Only Claude and Codex agents can be closed and resumed.'
    : [...leads, ...(fleet.worker_rows ?? [])].some((a) => a.state === 'working' || a.state === 'blocked')
      ? "Something in it is working or waiting on you: close it once it's quiet."
      : null;
  return (
    <label className={cn('mt-3 mb-1 flex items-start gap-2.5 text-sm', why ? 'cursor-default opacity-60' : 'cursor-pointer')}>
      <Checkbox className="mt-0.5" checked={checked && !why} disabled={Boolean(why)} onCheckedChange={(on) => onChange(on === true)} />
      <span>
        Close it while snoozed
        <span className="mt-0.5 block max-w-[46ch] text-xs text-muted-foreground">{why ?? "Ends its agents now, and reopens their conversations in a new tab, at this priority, when it wakes. Workers and services it started don't come back."}</span>
      </span>
    </label>
  );
}

// Snooze, re-snooze or wake one fleet. The server checks every request; the
// board's stream then shows the renamed fleet.
export function SnoozeDialog({ fleet, onClose }) {
  const dialog = useRef(null);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [suspend, setSuspend] = useState(false);

  useEffect(() => {
    const d = dialog.current;
    if (fleet && !d.open) {
      setCustom(localMinute(new Date(Date.now() + 60 * 60_000)));
      setBusy(false);
      setError(null);
      setSuspend(false);
      d.showModal();
    } else if (!fleet && d.open) {
      d.close();
    }
  }, [fleet]);

  async function act(action, body) {
    setBusy(true);
    setError(null);
    try {
      await post(`/api/${action}`, { address: fleet.agents[0].address, ...body, ...(action === 'snooze' && suspend ? { suspend: true } : {}) });
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const name = fleet ? (fleet.snooze ? fleet.snooze.name : fleet.name) : '';
  return (
    <dialog ref={dialog} onClose={onClose} className={dialogClass}>
      {fleet && (
        <>
          <h2 className="text-lg font-semibold">Snooze "{name}"</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {fleet.snooze
              ? `It is ${snoozedUntil(fleet.snooze.until)}. Pick a new time, or wake it now.`
              : 'It keeps its place. Its tab name shows when it wakes.'}
          </p>
          <SuspendChoice fleet={fleet} checked={suspend} onChange={setSuspend} />
          <div className="my-4 grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { for: '1h' })}>1 hour</Button>
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { for: '3h' })}>3 hours</Button>
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { until: nineAm(1) })}>Tomorrow 9 AM</Button>
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { until: nineAm(daysToMonday()) })}>Monday 9 AM</Button>
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { indefinitely: true })}>{suspend ? 'Until I resume it' : 'Until I wake it'}</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor="sz-custom" className="text-muted-foreground">Or until</label>
            <input id="sz-custom" type="datetime-local" className={cn(fieldClass, 'w-auto')} min={localMinute(new Date())} value={custom} onChange={(e) => setCustom(e.target.value)} />
            <Button variant="secondary" disabled={busy || !custom} onClick={() => act('snooze', { until: custom })}>Snooze</Button>
          </div>
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          <div className="mt-5 flex justify-between gap-2">
            {fleet.snooze ? (
              <Button disabled={busy} onClick={() => act('wake', {})}>Wake now</Button>
            ) : <span />}
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
          </div>
        </>
      )}
    </dialog>
  );
}
