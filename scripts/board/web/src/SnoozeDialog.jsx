import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn, dialogClass, fieldClass } from '@/lib/utils';
import { daysToMonday, localMinute, nineAm, post, snoozedUntil } from './format.js';

// Snooze, re-snooze or wake one fleet. The server checks every request; the
// board's stream then shows the renamed fleet.
export function SnoozeDialog({ fleet, onClose, onSnoozed }) {
  const dialog = useRef(null);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const d = dialog.current;
    if (fleet && !d.open) {
      setCustom(localMinute(new Date(Date.now() + 60 * 60_000)));
      setBusy(false);
      setError(null);
      d.showModal();
    } else if (!fleet && d.open) {
      d.close();
    }
  }, [fleet]);

  async function act(action, body) {
    setBusy(true);
    setError(null);
    try {
      await post(`/api/${action}`, { address: fleet.agents[0].address, ...body });
    } catch (e) {
      setError(e.message);
      setBusy(false);
      return;
    }
    if (action === 'snooze') await Promise.resolve(onSnoozed(fleet)).catch(() => {});
    onClose();
  }

  const name = fleet ? (fleet.snooze ? fleet.snooze.name : fleet.name) : '';
  return (
    <dialog ref={dialog} onClose={onClose} onCancel={(event) => { if (busy) event.preventDefault(); }} className={dialogClass}>
      {fleet && (
        <>
          <h2 className="text-lg font-semibold">Snooze "{name}"</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {fleet.snooze
              ? `It is ${snoozedUntil(fleet.snooze.until)}. Pick a new time, or wake it now.`
              : 'It keeps its place. Its tab name shows when it wakes.'}
          </p>
          <div className="my-4 grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { for: '1h' })}>1 hour</Button>
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { for: '3h' })}>3 hours</Button>
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { until: nineAm(1) })}>Tomorrow 9 AM</Button>
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { until: nineAm(daysToMonday()) })}>Monday 9 AM</Button>
            <Button variant="outline" disabled={busy} onClick={() => act('snooze', { indefinitely: true })}>Until I wake it</Button>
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
            <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          </div>
        </>
      )}
    </dialog>
  );
}
