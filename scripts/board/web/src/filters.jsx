import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { setting } from './setting.js';
import { StateDot } from './StatePills.jsx';

// Whether the Fleets table says where each fleet stands, as the board's model
// read it (standing.js), or shows each lead's latest message.
export const aiStatus = setting('overlord-board.ai-status', 'on');

const KEY = 'overlord-board.filters';
const DEFAULTS = { hideSnoozed: false, states: [] };

// The page's filters, kept in this browser so they last through reloads.
export function useFilters() {
  const [filters, setFilters] = useState(() => {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    } catch {
      return DEFAULTS;
    }
  });
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(filters)), [filters]);
  return [filters, (change) => setFilters((current) => ({ ...current, ...change }))];
}

export function Filters({ filters, onChange, counts, snoozed }) {
  const ai = aiStatus.use() === 'on';
  const toggle = (state) =>
    onChange({ states: filters.states.includes(state) ? filters.states.filter((s) => s !== state) : [...filters.states, state] });
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="State">
        {counts.map(([state, n]) => {
          const on = filters.states.includes(state);
          return (
            <Button
              key={state}
              size="xs"
              variant={on ? 'default' : 'outline'}
              className={cn('chip rounded-full font-normal', !n && !on && 'text-muted-foreground')}
              aria-pressed={on}
              onClick={() => toggle(state)}
            >
              <StateDot state={state} className={on ? 'ring-1 ring-primary-foreground/60' : ''} />
              {state} <span className="tabular-nums opacity-60">{n}</span>
            </Button>
          );
        })}
        {filters.states.length > 0 && (
          <Button size="xs" variant="link" className="px-1" onClick={() => onChange({ states: [] })}>All states</Button>
        )}
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground select-none">
        <Checkbox checked={filters.hideSnoozed} onCheckedChange={(on) => onChange({ hideSnoozed: on === true })} />
        Hide snoozed and suspended{snoozed ? ` (${snoozed})` : ''}
      </label>
      <label className="ai-status flex cursor-pointer items-center gap-2 text-xs text-muted-foreground select-none" title="On: one line on where the whole fleet stands, written by AI from everyone's latest messages, and a spinner also while it waits for something like a build or another fleet. Off: each lead's latest message, and a spinner only while an agent works.">
        <Checkbox checked={ai} onCheckedChange={(on) => aiStatus.set(on === true ? 'on' : 'off')} />
        AI status
      </label>
    </div>
  );
}
