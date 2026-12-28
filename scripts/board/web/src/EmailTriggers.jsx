import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Loader2, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn, dialogClass, fieldClass } from '@/lib/utils';
import { agoText, fleetName, post } from './format.js';
import { LABEL, Starter, submitKeys } from './JobForm.jsx';
import { failing } from './troubles.js';

// What came of an email: started a fleet, or why it didn't.
const RESULT = {
  queued: ['Starting', 'bg-muted text-muted-foreground'],
  starting: ['Starting', 'bg-muted text-muted-foreground'],
  started: ['Started', 'bg-success text-white'],
  repeat: ['Repeat', 'bg-muted text-muted-foreground'],
  telling: ['Repeat', 'bg-muted text-muted-foreground'],
  told: ['Repeat', 'bg-muted text-muted-foreground'],
  held: ['Not started', 'bg-warning/15 text-warning'],
  failed: ['Failed', 'bg-destructive text-white'],
};

const describeMatch = ({ from, subject, except, opening, contains }) => {
  const parts = [subject && `“${subject}” in the subject`, opening && `“${opening}” in its first lines`, contains && `“${contains}” anywhere in it`].filter(Boolean);
  const not = except ? `, unless its subject has ${except.split(', ').map((phrase) => `“${phrase}”`).join(' or ')}` : '';
  return `from ${from}${parts.length ? `, with ${parts.join(' and ')}` : ''}${not}`;
};
const openIn = (fleets, run) => (run.address ? fleets.find((f) => f.agents.some((a) => a.address === run.address)) : null);

function EmailRun({ run, fleets, now, busy, onStart, onDismiss }) {
  const [label, tone] = RESULT[run.result] ?? [run.result, 'bg-muted'];
  const fleet = openIn(fleets, run);
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <Badge className={cn('shrink-0 border-transparent', tone)}>{label}</Badge>
      <div className="min-w-0 break-words">
        {run.link ? <a href={run.link} target="_blank" rel="noreferrer" title="Open the email in Outlook" className="hover:underline">{run.subject}<ExternalLink className="ml-1 inline size-3 text-muted-foreground" /></a> : run.subject}
        {' '}<span className="text-xs whitespace-nowrap text-muted-foreground" title={new Date(run.received).toLocaleString()}>{agoText(run.received, now)}</span>
        {run.text && <span className="block text-xs text-muted-foreground">{run.text}</span>}
        {fleet && <a href={`#/fleet/${fleet.id}`} className="block text-xs text-info hover:underline">Open “{fleetName(fleet)}”</a>}
        {['repeat', 'told', 'held', 'failed'].includes(run.result) && <Button size="xs" variant="link" className="h-auto p-0 text-info" disabled={busy} onClick={() => onStart(run.key)}>Start a fleet on it</Button>}
        {onDismiss && <Dismiss busy={busy} onClick={onDismiss} className="ml-3" />}
      </div>
    </div>
  );
}

// Takes a failure the user knows about off the Triggers button.
export const Dismiss = ({ busy, onClick, className }) => <Button size="xs" variant="link" className={cn('dismiss h-auto p-0 text-info', className)} disabled={busy} title="Stop counting this failure on the Triggers button. It stays listed here." onClick={onClick}>Dismiss</Button>;

function EmailTrigger({ trigger, fleets, onEdit, now }) {
  const [busy, setBusy] = useState(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState(false);
  async function act(action, more) {
    setBusy(action);
    setError(null);
    try {
      await post('/api/trigger', { action, id: trigger.id, ...more });
    } catch (e) {
      setError(e.message);
    }
    setBusy(null);
    setAsking(false);
  }
  const button = (action, label, variant = 'ghost', title) => <Button size="xs" variant={variant} title={title} disabled={Boolean(busy)} onClick={() => act(action)}>{label}</Button>;
  const [last, ...earlier] = trigger.runs;
  const row = (run) => <EmailRun key={run.key} run={run} fleets={fleets} now={now} busy={Boolean(busy)} onStart={(key) => act('start', { key })} onDismiss={run === last && failing(trigger) ? () => act('dismiss') : null} />;
  return (
    <TableRow data-trigger={trigger.id} className={cn('hover:bg-transparent max-md:grid max-md:gap-1 max-md:px-4 max-md:py-3 max-md:[&>td]:block max-md:[&>td]:w-auto max-md:[&>td]:min-w-0 max-md:[&>td]:p-0', trigger.state !== 'on' && 'text-muted-foreground')}>
      <TableCell className="w-[32%] pl-4 align-top whitespace-normal">
        <span className="font-medium">{trigger.name}</span>
        {trigger.state !== 'on' && <Badge variant="outline" className="ml-2 font-normal text-muted-foreground">Paused</Badge>}
        <span className="block text-xs break-words text-muted-foreground">An email {describeMatch(trigger)}</span>
        {trigger.repeats === 'tell' && <span className="block text-xs text-muted-foreground">Repeats go to its open fleet</span>}
      </TableCell>
      <TableCell className="align-top text-sm whitespace-normal">
        {last ? row(last) : <span className="text-muted-foreground">No email yet</span>}
        {earlier.length > 0 && (
          <Button size="xs" variant="ghost" className="mt-1 -ml-2 text-muted-foreground" aria-expanded={history} onClick={() => setHistory(!history)}>
            {history ? <ChevronDown /> : <ChevronRight />}{earlier.length} earlier
          </Button>
        )}
        {history && <div className="mt-1 grid gap-1.5">{earlier.map(row)}</div>}
      </TableCell>
      <TableCell className="w-[21rem] min-w-[21rem] pr-4 text-right align-top">
        <div className="flex flex-wrap items-center justify-end gap-1 max-md:mt-1 max-md:justify-start">
          {asking ? (
            <>
              <span className="text-left text-xs whitespace-normal text-muted-foreground">Delete it? Fleets it started stay open.</span>
              {button('delete', 'Delete', 'destructive')}
              <Button size="xs" variant="outline" disabled={Boolean(busy)} onClick={() => setAsking(false)}>Keep</Button>
            </>
          ) : (
            <>
              {button('start', busy === 'start' ? 'Looking…' : 'Run on latest', 'outline', 'Start a fleet now on the latest email of the past week that matches')}
              {trigger.state === 'on' ? button('pause', 'Pause') : button('resume', 'Resume')}
              <Button size="xs" variant="ghost" onClick={() => onEdit(trigger)}>Edit</Button>
              <Button size="xs" variant="ghost" disabled={Boolean(busy)} onClick={() => setAsking(true)}>Delete</Button>
            </>
          )}
        </div>
        {error && <p className="error mt-1 text-left text-xs whitespace-normal text-destructive">{error}</p>}
      </TableCell>
    </TableRow>
  );
}

function MailState({ mail, on, now }) {
  if (!on) return null;
  if (mail?.error) return <p className="mail-state text-xs text-destructive" role="alert">Your mail couldn't be read: {mail.error} The board keeps trying.{mail.read_at ? ` It was last read ${agoText(mail.read_at, now)}.` : ''}</p>;
  return <p className="mail-state text-xs text-muted-foreground">{mail?.read_at ? `Mail last read ${agoText(mail.read_at, now)}.` : 'Your mail is read within five minutes.'}</p>;
}

// The email triggers: which emails each is for, and what came of the last
// ones. `triggers` is null until the board has answered.
export function EmailTriggers({ triggers, mail, fleets, onNew, onEdit, now }) {
  return (
    <section className="grid gap-3" aria-labelledby="email-triggers">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 id="email-triggers" className="text-lg font-semibold tracking-tight">When an email arrives</h2>
          <p className="mt-1 max-w-[75ch] text-sm text-muted-foreground">Each email that matches starts a new fleet on it. The board reads your Outlook mail every five minutes. An email with the same subject starts no second fleet while the first is open: it's listed here, or sent to that fleet if the trigger says so.</p>
        </div>
        <Button onClick={onNew}><Plus />New email trigger</Button>
      </header>
      {triggers?.length === 0 && (
        <Card className="py-8">
          <CardContent className="text-center text-sm text-muted-foreground">
            <p className="font-medium text-foreground">No email triggers yet</p>
            <p className="mx-auto mt-1 max-w-[60ch]">“New email trigger” says which emails to watch for, such as a build notification, and what the fleet should do about one.</p>
          </CardContent>
        </Card>
      )}
      {triggers?.length > 0 && (
        <>
          <Card className="email-triggers py-0">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent max-md:hidden [&>th]:h-9 [&>th]:text-xs [&>th]:text-muted-foreground">
                  <TableHead className="pl-4">Trigger</TableHead><TableHead>Last email</TableHead><TableHead><span className="sr-only">Actions</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {triggers.map((t) => <EmailTrigger key={t.id} trigger={t} fleets={fleets} onEdit={onEdit} now={now} />)}
              </TableBody>
            </Table>
          </Card>
          <MailState mail={mail} on={triggers.some((t) => t.state === 'on')} now={now} />
        </>
      )}
    </section>
  );
}

// Which of the past week's emails the form's trigger would have been for.
function Recent({ from, subject, except, opening, contains }) {
  const [said, setSaid] = useState(null);
  const asked = `${from}\n${subject}\n${except}\n${opening}\n${contains}`;
  const now = useRef(asked);
  now.current = asked;
  useEffect(() => setSaid(null), [asked]);
  async function look() {
    setSaid({ busy: true });
    const result = await post('/api/trigger', { action: 'recent', from, subject, except, opening, contains }).catch((e) => ({ error: e.message }));
    // The form may have changed while it looked.
    if (now.current === asked) setSaid(result);
  }
  return (
    <div className="recent grid gap-1 text-xs text-muted-foreground">
      <Button type="button" size="xs" variant="outline" className="w-fit" disabled={!from.trim() || said?.busy} onClick={look}>
        {said?.busy && <Loader2 className="animate-spin" />}{said?.busy ? 'Looking through your mail…' : 'Show recent emails that match'}
      </Button>
      {said?.error && <p className="text-destructive">{said.error}</p>}
      {said?.emails && (said.count ? (
        <>
          <p>{said.count} in the past week{said.count > said.emails.length ? ', the latest:' : ':'}</p>
          <ul className="grid gap-0.5">
            {said.emails.map((e) => <li key={e.key} className="min-w-0 truncate text-foreground" title={e.subject}><span className="text-muted-foreground">{new Date(e.received).toLocaleString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span> {e.subject}</li>)}
          </ul>
        </>
      ) : <p className="text-warning">None in the past week.</p>)}
    </div>
  );
}

const BLANK = { name: '', from: '', subject: '', except: '', opening: '', contains: '', message: '', priority: 1, repeats: 'note' };

// Make an email trigger, or edit one. `target` is { trigger } to edit it, or {}
// for a new one (with `start` to begin from), or null while it's closed.
export function TriggerDialog({ target, starters = [], fleets, onClose }) {
  const dialog = useRef(null);
  const [form, setForm] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const trigger = target?.trigger;
  useEffect(() => {
    const d = dialog.current;
    if (target && !d.open) {
      setBusy(false);
      setError(null);
      const { name, from, subject, except, opening, contains, message, priority, repeats } = { ...BLANK, ...target.start, ...trigger };
      setForm({ name, from, subject, except, opening, contains, message, priority, repeats });
      d.showModal();
    } else if (!target && d.open) d.close();
  }, [target]);
  const field = (name) => ({ value: form[name], onChange: (e) => setForm((f) => ({ ...f, [name]: e.target.value })) });
  const ready = form.name.trim() && form.from.trim() && form.message.trim();
  const save = async (e) => {
    e?.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await post('/api/trigger', { ...(trigger ? { action: 'edit', id: trigger.id } : { action: 'add' }), ...form });
      if (!trigger) location.hash = '#/triggers';
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  const order = fleets.filter((f) => !f.overlord).sort((a, b) => a.priority - b.priority);
  const places = Math.max(order.length + 1, form.priority);
  return (
    <dialog ref={dialog} onClose={onClose} className={cn(dialogClass, 'w-[min(640px,92vw)]')}>
      {target && (
        <form className="grid gap-3" onSubmit={save} onKeyDown={submitKeys(save)}>
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">{trigger ? `Edit "${trigger.name}"` : 'New email trigger'}</h2>
            {!trigger && !form.from && !form.message && starters.map((starter) => (
              <Starter key={starter.label} starter={starter} onPick={() => setForm((f) => ({ ...f, name: f.name || starter.name, from: starter.from, subject: starter.subject, message: starter.message }))} />
            ))}
          </div>
          <label className={LABEL}>
            Name
            <input className={fieldClass} placeholder="A few words, e.g. build notification" {...field('name')} />
          </label>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
            <label className={LABEL}>
              Email from
              <input className={fieldClass} placeholder="builds@example.com, or a domain" spellCheck={false} {...field('from')} />
            </label>
            <label className={LABEL}>
              Subject has (optional)
              <input className={fieldClass} placeholder="Triggered:" {...field('subject')} />
            </label>
            <label className={LABEL}>
              Subject doesn't have (optional)
              <input className={fieldClass} placeholder="Deactivated, Resolved" title="Phrases separated by commas: an email with any of them in its subject starts nothing" {...field('except')} />
            </label>
            <label className={LABEL}>
              First lines have (optional)
              <input className={fieldClass} placeholder="@name requested" spellCheck={false} {...field('opening')} />
            </label>
            <label className={LABEL}>
              Contains, anywhere (optional)
              <input className={fieldClass} placeholder="A phrase only those emails have" spellCheck={false} {...field('contains')} />
            </label>
          </div>
          <Recent from={form.from} subject={form.subject} except={form.except} opening={form.opening} contains={form.contains} />
          <label className={LABEL}>
            What the fleet should do
            <textarea rows={8} className={cn(fieldClass, 'min-h-24 resize-y py-2')} placeholder="What to find out or draft, and what it may change (nothing, unless you say). It's told which email it is, and reads it first." {...field('message')} />
          </label>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
            <label className={LABEL}>
              Same subject again, fleet still open
              <select className={cn(fieldClass, 'h-9')} {...field('repeats')}>
                <option value="note">Just list the email here</option>
                <option value="tell">Send it to that fleet</option>
              </select>
            </label>
            <label className={LABEL}>
              Priority
              <select className={cn(fieldClass, 'h-9')} value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: Number(e.target.value) }))}>
                {Array.from({ length: places }, (_, i) => <option key={i} value={i + 1}>{i + 1}{i === 0 ? ' · at the top' : ''}</option>)}
              </select>
            </label>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={!ready || busy}>{trigger ? 'Save' : 'Start watching'}</Button>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <span className="text-xs text-muted-foreground">⌘ Enter saves it</span>
          </div>
        </form>
      )}
    </dialog>
  );
}
