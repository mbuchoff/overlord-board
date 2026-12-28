import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn, dialogClass, fieldClass } from '@/lib/utils';
import { draftKey, drafts } from './drafts.js';
import { fleetName, localDay, nextText, post } from './format.js';
import { DAY_CHOICES, DAYS, EVERY_CHOICES, fieldsOf, missingIn, repeatOf } from './schedule.js';

export const LABEL = 'grid gap-1.5 text-xs font-medium text-muted-foreground';
const SELECT = cn(fieldClass, 'h-9');

// When a job runs, until when, and which runs it shows the user. `value` is
// { schedule, tell, until }, with schedule as schedule.js has it.
export function ScheduleFields({ value, onChange }) {
  const { schedule, tell, until } = value;
  const set = (more) => onChange({ ...value, schedule: { ...schedule, ...more } });
  const setTime = (i, time) => set({ times: schedule.times.map((t, at) => (at === i ? time : t)) });
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        <label className={LABEL}>
          Repeats
          <select className={SELECT} value={schedule.days} onChange={(e) => set({ days: e.target.value })}>
            {DAY_CHOICES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {schedule.days === 'biweekly' && (
          <label className={LABEL}>
            First day
            <input type="date" className={SELECT} value={schedule.first ?? ''} onChange={(e) => set({ first: e.target.value })} />
          </label>
        )}
        <label className={LABEL}>
          When
          <select className={SELECT} value={schedule.how} onChange={(e) => set({ how: e.target.value })}>
            <option value="at">At set times</option>
            <option value="every">Through the day</option>
          </select>
        </label>
      </div>
      {schedule.days === 'some' && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const on = schedule.some.includes(DAYS[d]);
            return (
              <Button key={d} type="button" size="xs" variant={on ? 'default' : 'outline'} className="rounded-full capitalize" aria-pressed={on} onClick={() => set({ some: on ? schedule.some.filter((s) => s !== DAYS[d]) : [...schedule.some, DAYS[d]] })}>
                {DAYS[d]}
              </Button>
            );
          })}
        </div>
      )}
      {schedule.how === 'at' ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Times">
          {schedule.times.map((time, i) => (
            <span key={i} className="inline-flex items-center gap-0.5">
              <input type="time" aria-label={`Time ${i + 1}`} className={cn(fieldClass, 'h-9 w-auto')} value={time} onChange={(e) => setTime(i, e.target.value)} />
              {schedule.times.length > 1 && <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove time ${i + 1}`} onClick={() => set({ times: schedule.times.filter((_, at) => at !== i) })}><X /></Button>}
            </span>
          ))}
          <Button type="button" size="xs" variant="ghost" onClick={() => set({ times: [...schedule.times, ''] })}><Plus />Another time</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Every
          <select aria-label="How often" className={cn(SELECT, 'w-auto')} value={schedule.every} onChange={(e) => set({ every: e.target.value })}>
            {!EVERY_CHOICES.some(([id]) => id === schedule.every) && <option value={schedule.every}>{schedule.every}</option>}
            {EVERY_CHOICES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          from
          <input type="time" aria-label="From" className={cn(fieldClass, 'h-9 w-auto')} value={schedule.from} onChange={(e) => set({ from: e.target.value })} />
          to
          <input type="time" aria-label="To" className={cn(fieldClass, 'h-9 w-auto')} value={schedule.to} onChange={(e) => set({ to: e.target.value })} />
          <span className="text-xs">(optional)</span>
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        <label className={LABEL}>
          Show me
          <select className={SELECT} value={tell} onChange={(e) => onChange({ ...value, tell: e.target.value })}>
            <option value="always">Every run</option>
            <option value="changes">Only news, failures and the end</option>
          </select>
        </label>
        <label className={LABEL}>
          Last day (optional)
          <input type="date" className={SELECT} min={localDay(new Date())} value={until} onChange={(e) => onChange({ ...value, until: e.target.value })} />
        </label>
      </div>
    </div>
  );
}

// What the server makes of a job's form: when it runs, or what's wrong with it.
export function useJobPlan(body, missing) {
  const [plan, setPlan] = useState(null);
  const asked = JSON.stringify(body);
  useEffect(() => {
    if (!body) return undefined;
    if (missing) {
      setPlan({ ok: false, error: missing });
      return undefined;
    }
    let stale = false;
    const wait = setTimeout(async () => {
      try {
        const response = await fetch('/api/job', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, preview: true }) });
        const said = await response.json();
        if (!stale) setPlan(response.ok && !said.error ? { ok: true, ...said } : { ok: false, error: said.error });
      } catch {
        if (!stale) setPlan({ ok: false, error: "The board didn't answer." });
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(wait);
    };
  }, [asked, missing]);
  return plan;
}

// The line under a job's form: when it first runs and where, or what's missing.
export function JobPlan({ plan, children }) {
  return (
    <p className={cn('task-plan min-h-5 text-xs', plan && !plan.ok ? 'text-warning' : 'text-muted-foreground')} aria-live="polite">
      {!plan ? ' ' : plan.ok ? <>Runs {plan.when}{plan.next ? <>, next <span className="text-foreground">{nextText(plan.next)}</span></> : ''}{children}.</> : plan.error}
    </p>
  );
}

// ⌘ Enter saves a form, as it sends everywhere on the board; Enter alone in a
// one-line field doesn't.
export const submitKeys = (submit) => (e) => {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
  if (e.metaKey || e.ctrlKey) submit(e);
  else if (e.target.tagName === 'INPUT') e.preventDefault();
};

// Fills in a message from the configured starters. Not inside the box's <label>,
// which would make it the label's control.
export function Starter({ starter, onPick }) {
  return <Button type="button" size="xs" variant="link" className="h-auto p-0 text-info" onClick={onPick}>Start from “{starter.label}”</Button>;
}

function Where({ value, current, disabled, onPick, title, children }) {
  return (
    <label className={cn('flex items-start gap-2.5 rounded-md border px-3 py-2 text-sm', disabled ? 'opacity-60' : 'cursor-pointer', current === value && 'border-info/60 bg-info/5')}>
      <input type="radio" name="job-chat" className="mt-1" checked={current === value} disabled={disabled} onChange={() => onPick(value)} />
      <span>{title}<span className="block text-xs text-muted-foreground">{children}</span></span>
    </label>
  );
}

const messageDraft = (address) => `job:${draftKey(address)}`;

// Schedule a job in a fleet's chat or a branch of it, or edit a job. `target`
// is { fleet } or { job }, or null while it's closed.
export function JobDialog({ target, starters = [], onClose }) {
  const dialog = useRef(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { fleet, job } = target ?? {};

  useEffect(() => {
    const d = dialog.current;
    if (target && !d.open) {
      setBusy(false);
      setError(null);
      if (job) {
        setForm({ name: job.name, message: job.message, schedule: fieldsOf(job.repeat), tell: job.tell, until: job.until ?? '' });
      } else {
        const lead = fleet.agents.find((a) => a.app === 'claude-code') ?? fleet.agents[0];
        setForm({
          address: lead.address,
          chat: lead.app === 'claude-code' ? 'branch' : 'same',
          name: `${fleetName(fleet)} watch`.slice(0, 60),
          message: drafts.get(messageDraft(lead.address)),
          schedule: fieldsOf('daily every 2h 08:00-18:00'),
          tell: 'changes',
          until: '',
        });
      }
      d.showModal();
    } else if (!target && d.open) d.close();
  }, [target]);

  const set = (more) => setForm((f) => ({ ...f, ...more }));
  const body = target && form ? {
    ...(job ? { action: 'edit', id: job.id } : { action: 'add', chat: form.chat, address: form.address }),
    name: form.name,
    message: form.message,
    repeat: repeatOf(form.schedule),
    tell: form.tell,
    until: form.until || null,
  } : null;
  const plan = useJobPlan(body, form && missingIn(form.schedule));

  const save = async (e) => {
    e?.preventDefault();
    if (!plan?.ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      await post('/api/job', body);
      if (!job) {
        drafts.set(messageDraft(form.address), '');
        location.hash = '#/triggers';
      }
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  const write = (message) => {
    set({ message });
    if (!job) drafts.set(messageDraft(form.address), message);
  };
  const codex = fleet?.agents.find((a) => a.address === form?.address)?.app === 'codex';
  return (
    <dialog ref={dialog} onClose={onClose} className={cn(dialogClass, 'w-[min(640px,92vw)]')}>
      {target && form && (
        <form className="grid gap-3" onSubmit={save} onKeyDown={submitKeys(save)}>
          <h2 className="text-lg font-semibold">{job ? `Edit "${job.name}"` : `Schedule a job from "${fleetName(fleet)}"`}</h2>
          {!job && fleet.agents.length > 1 && (
            <label className={LABEL}>
              Whose chat
              <select className={SELECT} value={form.address} onChange={(e) => set({ address: e.target.value, chat: fleet.agents.find((a) => a.address === e.target.value).app === 'claude-code' ? form.chat : 'same' })}>
                {fleet.agents.map((a) => <option key={a.address} value={a.address}>{a.address} · {a.app === 'codex' ? 'Codex' : 'Claude'}{a.name ? ` · ${a.name}` : ''}</option>)}
              </select>
            </label>
          )}
          {!job && (
            <div className="grid gap-2" role="radiogroup" aria-label="Where it runs">
              <Where value="branch" current={form.chat} disabled={codex} onPick={(chat) => set({ chat })} title="In a branch of this chat">
                {codex ? 'Only a Claude chat can be branched.' : 'Copied once, now: it knows everything said here, and this chat stays free for you. Best for watching a release.'}
              </Where>
              <Where value="same" current={form.chat} onPick={(chat) => set({ chat })} title="In this chat">
                Its messages arrive here, between yours. Best for a short follow-up.
              </Where>
            </div>
          )}
          <label className={LABEL}>
            Name
            <input className={fieldClass} value={form.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
          <div className={LABEL}>
            <span className="flex items-center justify-between gap-2">
              <label htmlFor="job-message">What to do each time</label>
              {!job && !form.message && starters.map((starter) => (
                <Starter key={starter.label} starter={starter} onPick={() => write(starter.message)} />
              ))}
            </span>
            <textarea id="job-message" rows={7} autoFocus className={cn(fieldClass, 'min-h-24 resize-y py-2')} value={form.message} placeholder="What to check, what it may change (nothing, unless you say), and when the job is done." onChange={(e) => write(e.target.value)} />
          </div>
          <ScheduleFields value={form} onChange={setForm} />
          <JobPlan plan={plan} />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={!plan?.ok || busy}>{job ? 'Save' : 'Schedule it'}</Button>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <span className="text-xs text-muted-foreground">⌘ Enter saves it</span>
          </div>
        </form>
      )}
    </dialog>
  );
}
