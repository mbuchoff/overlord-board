import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { ago, isNew } from './format.js';

// Each state's dot: green and pulsing while it works, red when it's stuck,
// solid when it has finished its turn, faint while it waits with nothing new,
// hollow when suspended. Blue is kept for what's new to the user.
const DOT = {
  working: 'bg-success animate-pulse',
  blocked: 'bg-destructive',
  error: 'bg-destructive',
  done: 'bg-foreground/70',
  idle: 'bg-muted-foreground/40',
  suspended: 'border border-muted-foreground/60',
};

export function StateDot({ state, className }) {
  return <span aria-hidden="true" className={cn('inline-block size-2 shrink-0 rounded-full', DOT[state] ?? 'bg-muted-foreground/40', className)} />;
}

// An agent's state, and whether it has something new for the user. A snoozed
// fleet asks for nothing, so it shows only its state.
export function StatePills({ agent, snoozed, wake, now }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className={cn('inline-flex items-center gap-1.5 text-sm', (agent.state === 'blocked' || agent.state === 'error') && 'font-medium text-destructive')}>
        <StateDot state={agent.state} />
        {agent.state}
        <span className="text-xs font-normal text-muted-foreground">for {ago(agent.since_ms, now)}</span>
      </span>
      {agent.scheduled === 'running' && <Badge variant="outline" className="font-normal text-muted-foreground">scheduled run</Badge>}
      {!snoozed && wake === 'woken' && <Badge className="border-transparent bg-warning/15 text-warning">Snooze ended</Badge>}
      {!snoozed && (wake == null || wake === 'answer') && isNew(agent, wake) && <Badge className="border-transparent bg-info text-white">New answer</Badge>}
      {agent.background && <span className="basis-full text-xs text-muted-foreground">in the background: {agent.background}</span>}
    </span>
  );
}
