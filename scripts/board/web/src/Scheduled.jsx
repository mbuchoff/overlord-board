import { useState } from 'react';
import { CalendarClock, ChevronDown, ChevronRight, Loader2, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { Dismiss } from './EmailTriggers.jsx';
import { ago, agoText, fleetName, nextText, post } from './format.js';
import { revealAgent } from './reveal.js';
import { failing } from './troubles.js';

// How a run went: blue for something new to the user, red for a failure.
const RESULT = {
  quiet: ['Nothing new', 'bg-muted text-muted-foreground'],
  news: ['News', 'bg-info text-white'],
  done: ['Finished', 'bg-success text-white'],
  stopped: ['Stopped', 'bg-warning/15 text-warning'],
  failed: ['Failed', 'bg-destructive text-white'],
};

function Run({ run, now, className }) {
  const [label, tone] = RESULT[run.result] ?? [run.result, 'bg-muted'];
  return (
    <div className={cn('flex min-w-0 items-baseline gap-2', className)}>
      <Badge className={cn('shrink-0 border-transparent', tone)}>{label}</Badge>
      <span className="min-w-0 break-words">{run.text} <span className="text-xs whitespace-nowrap text-muted-foreground" title={new Date(run.at).toLocaleString()}>{agoText(run.at, now)}</span></span>
    </div>
  );
}

// The jobs that run in a fleet's chat, on its row and page; just a clock on a
// collapsed row.
export function JobMark({ fleet }) {
  if (!fleet.jobs?.length) return null;
  const title = fleet.jobs.map((job) => `Scheduled job "${job.name}", ${job.state === 'on' ? job.when : job.state}`).join('\n');
  return <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" role="img" aria-label={title}><title>{title}</title></CalendarClock>;
}

export function JobBadges({ fleet }) {
  return (fleet.jobs ?? []).map((job) => (
    <Badge key={job.id} variant="outline" className="max-w-full gap-1 font-normal text-muted-foreground" title={`Scheduled job "${job.name}"${job.state === 'on' ? '' : `, ${job.state}`}`}>
      <CalendarClock /><span className="truncate">{job.state === 'on' ? job.when : job.state}</span>
    </Badge>
  ));
}

function whereOf(job, fleet) {
  if (job.chat.how === 'branch') return `a branch of “${job.chat.from}”`;
  return job.chat.how === 'same' ? (fleet ? `in “${fleet}”` : "in an agent's chat, closed now") : 'its own chat';
}

function NextRun({ job, now }) {
  if (job.running) return <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-success" />Running for {ago(job.running.at, now).replace('just now', 'a moment')}</span>;
  if (job.chat.branching) return <span className="inline-flex items-center gap-1.5 text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Copying the chat…</span>;
  if (job.waiting) return <span className="text-warning">{job.waiting}</span>;
  if (job.due) return 'Starting…';
  if (job.state !== 'on') return <span className="text-muted-foreground capitalize">{job.state}</span>;
  return job.next ? nextText(job.next) : '';
}

function Job({ job, fleets, onEdit, now }) {
  const [busy, setBusy] = useState(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState(false);
  const fleet = fleets.find((f) => f.agents.some((a) => a.address === job.chat.address));
  async function act(action) {
    setBusy(action);
    setError(null);
    try {
      const result = await post('/api/job', { action, id: job.id });
      if (action === 'open') {
        location.hash = '#/';
        revealAgent(result.address);
      }
    } catch (e) {
      setError(e.message);
    }
    setBusy(null);
    setAsking(false);
  }
  const button = (action, label, variant = 'ghost') => <Button size="xs" variant={variant} disabled={Boolean(busy)} onClick={() => act(action)}>{label}</Button>;
  const [last, ...earlier] = job.runs;
  return (
    <TableRow data-job={job.id} className={cn('hover:bg-transparent max-md:grid max-md:gap-1 max-md:px-4 max-md:py-3 max-md:[&>td]:block max-md:[&>td]:w-auto max-md:[&>td]:min-w-0 max-md:[&>td]:p-0', job.state !== 'on' && 'text-muted-foreground')}>
      <TableCell className="w-[28%] pl-4 align-top whitespace-normal">
        <span className="font-medium">{job.name}</span>
        <span className="block text-xs text-muted-foreground first-letter:capitalize">{job.when}{job.until ? `, until ${new Date(`${job.until}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric' })}` : ''}</span>
        <span className="block text-xs text-muted-foreground">{whereOf(job, fleet && fleetName(fleet))}{job.tell === 'changes' ? ' · shows only news' : ''}</span>
      </TableCell>
      <TableCell className="w-[18%] align-top whitespace-normal">
        <NextRun job={job} now={now} />
        {job.skipped && <span className="block text-xs text-warning">Skipped {nextText(job.skipped.at)}: {job.skipped.why}</span>}
      </TableCell>
      <TableCell className="align-top text-sm whitespace-normal">
        {last ? <Run run={last} now={now} /> : <span className="text-muted-foreground">Hasn't run yet</span>}
        {failing(job) && <Dismiss busy={Boolean(busy)} onClick={() => act('dismiss')} />}
        {earlier.length > 0 && (
          <Button size="xs" variant="ghost" className="mt-1 -ml-2 text-muted-foreground" aria-expanded={history} onClick={() => setHistory(!history)}>
            {history ? <ChevronDown /> : <ChevronRight />}{earlier.length} earlier
          </Button>
        )}
        {history && <div className="mt-1 grid gap-1.5">{earlier.map((run) => <Run key={run.at} run={run} now={now} />)}</div>}
      </TableCell>
      <TableCell className="w-[21rem] min-w-[21rem] pr-4 text-right align-top">
        <div className="flex flex-wrap items-center justify-end gap-1 max-md:mt-1 max-md:justify-start">
          {asking ? (
            <>
              <span className="text-left text-xs whitespace-normal text-muted-foreground">Delete it? It won't run again.{fleet ? ' Its chat stays open.' : job.chat.how !== 'same' && job.chat.started ? ' Its chat goes to Recently closed.' : ''}</span>
              {button('delete', 'Delete', 'destructive')}
              <Button size="xs" variant="outline" disabled={Boolean(busy)} onClick={() => setAsking(false)}>Keep</Button>
            </>
          ) : (
            <>
              {fleet
                ? <Button asChild size="xs" variant="outline"><a href={`#/fleet/${fleet.id}`}>Open chat</a></Button>
                : job.chat.started && button('open', busy === 'open' ? 'Opening…' : 'Open chat', 'outline')}
              {!job.running && !job.due && !job.chat.branching && button('run', 'Run now', 'outline')}
              {job.state === 'on' ? button('pause', 'Pause') : button('resume', job.state === 'paused' ? 'Resume' : 'Start again')}
              <Button size="xs" variant="ghost" onClick={() => onEdit(job)}>Edit</Button>
              <Button size="xs" variant="ghost" disabled={Boolean(busy)} onClick={() => setAsking(true)}>Delete</Button>
            </>
          )}
        </div>
        {error && <p className="error mt-1 text-left text-xs whitespace-normal text-destructive">{error}</p>}
      </TableCell>
    </TableRow>
  );
}

// The scheduled jobs, on the Triggers page: when each runs next and how it last went. A
// job's own chat shows among the fleets only while it runs or has something to
// say. `jobs` is null until the board has answered.
export function Scheduled({ jobs, fleets, onNew, onEdit, now }) {
  return (
    <section className="grid gap-3" aria-labelledby="scheduled-jobs">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 id="scheduled-jobs" className="text-lg font-semibold tracking-tight">On a schedule</h2>
          <p className="mt-1 max-w-[75ch] text-sm text-muted-foreground">Each job goes on in one chat, so it knows what it found before. Its own chat closes between runs; “Got it” on a result closes it too.</p>
        </div>
        <Button onClick={onNew}><Plus />New job</Button>
      </header>
      {!jobs && <p className="sub">Loading…</p>}
      {jobs?.length === 0 && (
        <Card id="scheduled" className="py-8">
          <CardContent className="text-center text-sm text-muted-foreground">
            <p className="font-medium text-foreground">No scheduled jobs yet</p>
            <p className="mx-auto mt-1 max-w-[60ch]">“New job” starts one in a chat of its own, such as a brief every weekday morning. To watch a release, press Schedule on its fleet: the job runs in a branch of that chat.</p>
          </CardContent>
        </Card>
      )}
      {jobs?.length > 0 && (
        <Card id="scheduled" className="scheduled py-0">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent max-md:hidden [&>th]:h-9 [&>th]:text-xs [&>th]:text-muted-foreground">
                <TableHead className="pl-4">Job</TableHead><TableHead>Next run</TableHead><TableHead>Last run</TableHead><TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.map((job) => <Job key={job.id} job={job} fleets={fleets} onEdit={onEdit} now={now} />)}
            </TableBody>
          </Table>
        </Card>
      )}
    </section>
  );
}
