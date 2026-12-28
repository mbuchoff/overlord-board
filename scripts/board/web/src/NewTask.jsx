import { useEffect, useRef, useState } from 'react';
import { Loader2, Paperclip, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn, fieldClass } from '@/lib/utils';
import { drafts } from './drafts.js';
import { fleetName } from './FleetTable.jsx';
import { sizeText } from './FileView.jsx';
import { holdFile, post } from './format.js';
import { JobPlan, ScheduleFields, Starter, useJobPlan } from './JobForm.jsx';
import { revealAgent } from './reveal.js';
import { fieldsOf, missingIn, repeatOf } from './schedule.js';
// Fleet kinds and the form's starters come from the board server.
const BLANK = { kind: '', ticket: '', title: '', request: '', files: [], agent: 'claude', at: 1, repeats: false, schedule: fieldsOf('weekdays at 09:00'), tell: 'always', until: '' };
// A form field's label, above it.
const LABEL = 'grid gap-1.5 text-xs font-medium text-muted-foreground';

const DRAFT = 'new-task';

function loadForm() {
  try {
    return { ...BLANK, ...JSON.parse(drafts.get(DRAFT) || '{}') };
  } catch {
    return BLANK;
  }
}

const idsOf = (files) => files.map((f) => f.id);

// What the server gets: only the fields this kind uses.
function bodyOf(form, kind) {
  return { ...form, kind: kind.id, files: idsOf(form.files), ticket: kind.ticket ? form.ticket : '', agent: kind.agents.includes(form.agent) ? form.agent : kind.agents[0] };
}

export function NewTask({ fleets, kinds, starters = [], onSchedule = false, onEmailTrigger, onClose }) {
  const [form, setForm] = useState(() => ({
    ...loadForm(),
    ...(onSchedule ? { kind: kinds.find((kind) => kind.scheduled)?.id ?? kinds[0].id, repeats: true } : {}),
  }));
  const [result, setPlan] = useState(null);
  const plan = result?.form === form ? result : null;
  const request = useRef(null);
  const kind = kinds.find((item) => item.id === form.kind) ?? kinds[0];
  const agent = kind.agents.includes(form.agent) ? form.agent : kind.agents[0];
  const scheduled = form.repeats && (kind.scheduled || onSchedule);
  const job = scheduled ? { action: 'add', chat: 'new', name: form.title, message: form.request, agent, at: form.at, repeat: repeatOf(form.schedule), tell: form.tell, until: form.until || null, files: idsOf(form.files) } : null;
  const jobPlan = useJobPlan(job, scheduled && missingIn(form.schedule));
  const set = (field, value) => setForm((f) => ({ ...f, [field]: value }));

  const chooser = useRef(null);
  const [uploading, setUploading] = useState(0);
  const [attachError, setAttachError] = useState(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function attach(files) {
    setAttachError(null);
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const held = await holdFile(file);
        const add = (f) => ({ ...f, files: [...f.files, held] });
        // The form can be closed while a file uploads: its draft gets the file.
        if (mounted.current) setForm(add);
        else drafts.set(DRAFT, JSON.stringify(add(loadForm())));
      } catch (e) {
        setAttachError(`${file.name}: ${e.message}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }
  const takeFiles = (e, data) => {
    if (!data.files.length) return;
    e.preventDefault();
    attach([...data.files]);
  };

  useEffect(() => request.current?.focus(), []);
  useEffect(() => drafts.set(DRAFT, JSON.stringify(form)), [form]);
  useEffect(() => {
    if (scheduled) return undefined;
    let stale = false;
    const wait = setTimeout(async () => {
      try {
        const response = await fetch('/api/new-task', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...bodyOf(form, kind), preview: true }),
        });
        const said = await response.json();
        if (!stale) setPlan(response.ok && !said.error ? { ok: true, ...said, form } : { ok: false, error: said.error, form });
      } catch {
        if (!stale) setPlan({ ok: false, error: "The board didn't answer.", form });
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(wait);
    };
  }, [form, kind, scheduled]);

  const start = (e) => {
    e?.preventDefault();
    if (uploading > 0) return;
    if (scheduled) {
      if (!jobPlan?.ok) return;
      onClose();
      post('/api/job', job, { background: true }).then(() => {
        drafts.set(DRAFT, '');
        location.hash = '#/triggers';
      }).catch(() => {});
      return;
    }
    if (!plan?.ok) return;
    onClose();
    post('/api/new-task', bodyOf(form, kind))
      .then((started) => {
        drafts.set(DRAFT, JSON.stringify({ kind: kind.id, agent }));
        revealAgent(started.address);
      })
      .catch(() => {});
  };
  // ⌘ Enter starts it, as it sends everywhere on the board. Enter alone in
  // the Ticket or Name field doesn't, as a form would: Enter never sends.
  const onKeyDown = (e) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    if (e.metaKey || e.ctrlKey) start(e);
    else if (e.target.tagName === 'INPUT') e.preventDefault();
  };
  const order = fleets.filter((f) => !f.overlord).sort((a, b) => a.priority - b.priority);
  const who = kind.startLabel ?? (plan?.agent === 'codex' ? 'Codex' : 'Claude');
  return (
    <form
      className="grid gap-3"
      onSubmit={start}
      onKeyDown={onKeyDown}
      onDragOver={(e) => [...e.dataTransfer.types].includes('Files') && e.preventDefault()}
      onDrop={(e) => takeFiles(e, e.dataTransfer)}
      onPaste={(e) => takeFiles(e, e.clipboardData)}
    >
      {kinds.length > 1 && <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind of task">
        {kinds.map((k) => (
          <Button key={k.id} type="button" size="sm" role="radio" aria-checked={k.id === kind.id} variant={k.id === kind.id ? 'default' : 'outline'} className="rounded-full" onClick={() => set('kind', k.id)}>
            {k.label}
          </Button>
        ))}
      </div>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
        {kind.ticket && !scheduled && (
          <label className={LABEL}>
            Ticket{kind.ticket === 'required' ? '' : ' (optional)'}
            <input className={fieldClass} value={form.ticket} placeholder={kind.ticketPlaceholder ?? "e.g. GARDEN-12"} onChange={(e) => set('ticket', e.target.value)} />
          </label>
        )}
        <label className={LABEL}>
          Name{!scheduled && (kind.defaultTitle || (kind.titleOptionalWithTicket && (kind.ticket === 'required' || form.ticket.trim()))) ? ' (optional)' : ''}
          <input className={fieldClass} value={form.title} placeholder={scheduled ? 'A few words' : kind.titlePlaceholder} onChange={(e) => set('title', e.target.value)} />
        </label>
      </div>
      {kind.scheduled && (
        <div className="inline-flex w-fit rounded-md border p-0.5" role="group" aria-label="How often">
          <Button type="button" size="xs" variant={scheduled ? 'ghost' : 'secondary'} aria-pressed={!scheduled} onClick={() => set('repeats', false)}>Once, now</Button>
          <Button type="button" size="xs" variant={scheduled ? 'secondary' : 'ghost'} aria-pressed={scheduled} onClick={() => set('repeats', true)}>On a schedule</Button>
          {onEmailTrigger && <Button type="button" size="xs" variant="ghost" onClick={() => { onClose(); onEmailTrigger({ name: form.title, message: form.request }); }}>When an email arrives…</Button>}
        </div>
      )}
      {scheduled && <ScheduleFields value={form} onChange={setForm} />}
      <div className={LABEL}>
        <span className="flex items-center justify-between gap-2">
          <label htmlFor="new-task-request">{scheduled ? 'What to do each time' : kind.requestLabel ?? (kind.requestOptional ? 'Task (optional)' : 'Task')}</label>
          {scheduled && !form.request && starters.map((starter) => (
            <Starter key={starter.label} starter={starter} onPick={() => setForm((f) => ({ ...f, title: f.title || starter.name, request: starter.message }))} />
          ))}
        </span>
        <textarea id="new-task-request" ref={request} rows={6} className={cn(fieldClass, 'min-h-24 resize-y py-2')} value={form.request} placeholder={scheduled ? 'What to check or write, and what it may change (nothing, unless you say).' : kind.requestPlaceholder} onChange={(e) => set('request', e.target.value)} />
      </div>
      <div className="attached flex flex-wrap items-center gap-1.5 text-xs">
        <Button type="button" size="xs" variant="outline" disabled={uploading > 0} title="They're put in the fleet's folder when it starts, and the task says where. You can also drop or paste files into the form." onClick={() => chooser.current?.click()}>
          {uploading > 0 ? <Loader2 className="animate-spin" /> : <Paperclip />}Attach files
        </Button>
        <input
          ref={chooser}
          type="file"
          multiple
          hidden
          aria-label="Files to attach"
          onChange={(e) => {
            const files = [...e.target.files];
            e.target.value = '';
            attach(files);
          }}
        />
        {form.files.map((f) => (
          <span key={f.id} className="inline-flex max-w-full items-center gap-1 rounded-md border bg-muted/40 py-0.5 pr-0.5 pl-2">
            <span className="truncate" title={f.name}>{f.name}</span>
            <span className="shrink-0 text-muted-foreground">{sizeText(f.bytes)}</span>
            <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => setForm((now) => ({ ...now, files: now.files.filter((other) => other.id !== f.id) }))}><X /></Button>
          </span>
        ))}
        {attachError && <span className="text-destructive" role="alert">{attachError}</span>}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
        {kind.agents.length > 1 && (
          <label className={LABEL}>
            Agent
            <select className={cn(fieldClass, 'h-9')} value={agent} onChange={(e) => set('agent', e.target.value)}>
              <option value="claude">Claude</option>
              <option value="codex">Codex</option>
            </select>
          </label>
        )}
        <label className={LABEL}>
          Priority
          <select className={cn(fieldClass, 'h-9')} value={form.at} onChange={(e) => set('at', Number(e.target.value))}>
            <option value={1}>1 · at the top</option>
            {order.map((f) => <option key={f.id ?? f.key} value={f.priority + 1}>{f.priority + 1} · behind {fleetName(f)}</option>)}
          </select>
        </label>
      </div>
      {scheduled ? (
        <JobPlan plan={jobPlan}>, in one chat of its own in <code className="font-mono break-all text-foreground">{jobPlan?.cwd}</code></JobPlan>
      ) : <p className={cn('task-plan min-h-5 text-xs', plan && !plan.ok ? 'text-warning' : 'text-muted-foreground')} aria-live="polite">
        {!plan ? ' ' : plan.ok
          ? <>Starts {who} in <code className="font-mono break-all text-foreground">{plan.cwd}</code>, as fleet “{plan.tab}”, at priority {plan.at}.</>
          : plan.error}
      </p>}
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={uploading > 0 || (scheduled ? !jobPlan?.ok : !plan?.ok)}>{scheduled ? 'Schedule it' : 'Start'}</Button>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <span className="text-xs text-muted-foreground">⌘ Enter {scheduled ? 'schedules' : 'starts'} it</span>
      </div>
    </form>
  );
}
