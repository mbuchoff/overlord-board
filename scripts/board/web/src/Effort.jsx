import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn, fieldClass } from '@/lib/utils';
import { LEVELS, nextLevel, useEffort } from './effort.js';

const HOW = 'Types /effort in its tab, as if you typed it. Except for max, the level also becomes your default for new Claude sessions.';
const LOCKED = "It started with CLAUDE_CODE_EFFORT_LEVEL set, which /effort can't change.";
const BLOCKED = "It's waiting on a question in its tab. Answer it there first.";

// How long the effort button waits for another click before it changes the
// level, so clicking past one doesn't set it, and how long it then goes on
// naming the new level.
const CLICKS_MS = 1000;
const NAMED_MS = 1500;

// Ascending bars, one for each level, filled up to the agent's.
function EffortBars({ level }) {
  const filled = LEVELS.indexOf(level) + 1;
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      {LEVELS.map((name, i) => <rect key={name} x={1 + 3 * i} y={13 - 3 * i} width="2" height={2 + 3 * i} rx="0.5" opacity={i < filled ? 1 : 0.25} />)}
    </svg>
  );
}

// A Claude agent's effort, in its message box: a click goes one level up, and
// from the top back to the lowest. The level's name shows beside it meanwhile.
// It works while the agent does: Claude Code takes the level for its next turn.
export function EffortButton({ agent }) {
  const { known, pick } = useEffort(agent);
  const { effort = null, locked = null, picking = false, changed = false, error = null } = known ?? {};
  const [named, setNamed] = useState(false);
  useEffect(() => {
    if (picking) setNamed(true);
    if (picking || !named) return undefined;
    const timer = setTimeout(() => setNamed(false), NAMED_MS);
    return () => clearTimeout(timer);
  }, [picking, named]);
  if (agent.app !== 'claude-code') return null;
  const blocked = agent.state === 'blocked';
  const next = nextLevel(effort);
  const title = locked ? `Effort: ${locked}, locked. ${LOCKED}`
    : blocked ? BLOCKED
    : !known ? 'Reading its effort…'
    : `Effort: ${effort ?? 'not known yet'}. Click for ${next}. ${HOW}${agent.state === 'working' ? " It's working: the new level starts with its next turn." : ''}${error ? ` Last time: ${error}` : ''}`;
  return (
    // The title is on the wrapper, since a disabled button shows none.
    <span className="relative inline-flex" title={title}>
      <Button
        size="icon-sm"
        variant="outline"
        className="effort-level rounded-full"
        aria-label={`Effort: ${effort ?? 'not known yet'}`}
        disabled={!known || Boolean(locked) || blocked}
        onClick={() => pick(next, { wait: CLICKS_MS, background: true })}
      >
        <EffortBars level={effort} />
      </Button>
      <span role="status" className={cn('pointer-events-none absolute top-1/2 right-full mr-3 -translate-y-1/2 rounded-md border bg-popover px-2 py-0.5 text-xs whitespace-nowrap text-popover-foreground shadow-sm', !named && 'sr-only')}>
        {named && (picking || changed || !error ? effort : `still ${effort ?? 'as it was'}`)}
      </span>
    </span>
  );
}

// A Claude agent's effort on the fleet page, with a menu that changes it. An
// agent started with CLAUDE_CODE_EFFORT_LEVEL
// is locked at it.
export function EffortPicker({ agent }) {
  const { known, pick } = useEffort(agent);
  if (!known) return null;
  const { effort = null, locked, picking, changed, error } = known;
  if (locked) return <span className="text-xs text-muted-foreground" title={LOCKED}>Effort {locked} · locked</span>;
  const blocked = agent.state === 'blocked';
  return (
    <span className="effort inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <label className="inline-flex items-center gap-1.5" title={blocked ? BLOCKED : HOW}>
        Effort
        <select
          aria-label="Effort"
          className={cn(fieldClass, 'h-7 w-auto py-0 pr-7 pl-2 text-xs')}
          value={effort ?? ''}
          disabled={blocked || picking}
          onChange={(e) => pick(e.target.value)}
        >
          {!LEVELS.includes(effort) && <option value={effort ?? ''} disabled>{effort ?? 'not known yet'}</option>}
          {LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}
        </select>
      </label>
      {changed && <span>{effort === 'max' ? 'for this session only' : 'also your default for new Claude sessions'}</span>}
      {error && <span className="text-destructive">{error}</span>}
    </span>
  );
}
