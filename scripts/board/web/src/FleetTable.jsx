import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, ChevronDown, ChevronRight, GripVertical, Loader2, MoonStar, Paperclip, Pencil } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { useSlide } from './slide.js';
import { agoText, blockedWorkers, canRename, fleetName, isAgent, isNew, isStuck, kindOf, post, resumesAt, shortFolder, snoozedUntil } from './format.js';
import { CloseFleetButton } from './CloseDialog.jsx';
import { draftKey, drafts } from './drafts.js';
import { LatestMessage } from './LatestMessage.jsx';
import { MessageBox } from './MessageBox.jsx';
import { QuoteBubble } from './QuoteBubble.jsx';
import { RenameForm } from './Rename.jsx';
import { dropTarget } from './order.js';
import { StatePills } from './StatePills.jsx';
import { questionOf, withoutQuestion } from './question.js';
import { rowStanding } from './standing.js';
import { QuestionCallout } from './Question.jsx';
import { AddToNeeds } from './AddToNeeds.jsx';
import { UrgentToggle } from './Urgent.jsx';
import { JobBadges, JobMark } from './Scheduled.jsx';

// A fleet's mark down its left edge: red when a lead is stuck
// or a worker is blocked on a prompt, blue when one
// has something new for the user. A snoozed or suspended fleet has none.
function edgeOf(fleet, agent, wake) {
  if (fleet.snooze || fleet.suspended) return '';
  if (isStuck(agent) || blockedWorkers(fleet).length) return 'shadow-[inset_3px_0_0_var(--destructive)]';
  if (isNew(agent, wake)) return 'shadow-[inset_3px_0_0_var(--info)]';
  return '';
}

export function sizeOf(fleet) {
  // A filter may show fewer leads than the fleet has.
  const count = fleet.leads ?? fleet.agents.length;
  const leads = count > 1 ? `${count} leads` : 'one lead';
  if (fleet.workers) return `${leads} + ${fleet.workers} ${fleet.workers === 1 ? 'worker' : 'workers'}`;
  return count > 1 ? leads : 'fleet of one';
}

export { fleetName };

// The first line of a message as plain text, for a collapsed row.
function firstLine(text) {
  const line = (text ?? '').split('\n').find((l) => l.trim() && !/^\|[\s:|-]+\|$/.test(l)) ?? '';
  return line
    .replace(/^\s*(?:#+\s+|>\s*|[-*]\s+)/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/^\|\s*|\s*\|$/g, '')
    .replace(/\s*\|\s*/g, ' · ');
}

// A click on a row opens its fleet, unless it was on a control or the user
// was selecting text.
function opensFleet(event) {
  if (event.target.closest('button, a, textarea, input, label, .grip')) return false;
  return !window.getSelection()?.toString();
}

function Toggle({ collapsed, onToggle, name }) {
  return (
    <Button variant="ghost" size="icon-xs" className="toggle -ml-1 text-muted-foreground" aria-expanded={!collapsed} aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${name}`} onClick={onToggle}>
      {collapsed ? <ChevronRight /> : <ChevronDown />}
    </Button>
  );
}

// The workers blocked on a prompt, under the state of a lead that may say it's
// done: opens focus mode, where they're answered. None for a snoozed fleet.
function BlockedWorkers({ fleet }) {
  const blocked = fleet.snooze ? [] : blockedWorkers(fleet);
  if (!blocked.length) return null;
  return (
    <a className="blocked-workers mt-0.5 block text-xs font-medium text-destructive hover:underline" href="#/focus" title={`Waiting on you: ${blocked.map((a) => `${a.address} ${a.name ?? kindOf(a)}`).join(', ')}. Answer in focus mode.`}>
      {blocked.length === 1 ? `Worker ${blocked[0].name ?? blocked[0].address} is blocked` : `${blocked.length} workers are blocked`}
    </a>
  );
}

// How many files the fleet's agents linked, opening its view, where they're listed.
function FilesChip({ fleet }) {
  return (
    <Badge asChild variant="outline" className="files gap-1 font-normal text-muted-foreground">
      <a href={`#/fleet/${fleet.id}`} title={fleet.files.map((f) => f.name).join('\n')}>
        <Paperclip />{fleet.files.length}
      </a>
    </Badge>
  );
}

// Turns by the fleet's name, here and on its page, while it goes on without the user (`spinner` says
// how, from spinnerOf); else a violet moon while the fleet is snoozed. Its place is kept
// when there's neither, so names stay in line.
export function FleetMark({ spinner, snooze }) {
  const asleep = snooze && !spinner ? snoozedUntil(snooze.until).replace(/^s/, 'S') : null;
  return (
    <span className="fleet-mark inline-flex size-4 shrink-0 items-center justify-center">
      {spinner && (
        <span role="img" aria-label={spinner} title={spinner} className="inline-flex">
          <Loader2 className="size-3.5 animate-spin text-success" aria-hidden="true" />
        </span>
      )}
      {asleep && (
        <span role="img" aria-label={asleep} title={asleep} className="inline-flex">
          <MoonStar className="size-4 fill-current text-violet-600 dark:text-violet-400" aria-hidden="true" />
        </span>
      )}
    </span>
  );
}

function SnoozeBadge({ children }) {
  return (
    <Badge variant="outline" className="gap-1 border-dashed font-normal text-muted-foreground">
      <MoonStar />{children}
    </Badge>
  );
}

// Resume or forget a suspended fleet. Forgetting asks first.
function SuspendedActions({ fleet }) {
  const [busy, setBusy] = useState(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(null);
  async function act(action) {
    setBusy(action);
    setError(null);
    try {
      await post(`/api/${action}`, { id: fleet.suspended.id });
    } catch (e) {
      setError(e.message);
      setBusy(null);
      setAsking(false);
    }
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {asking ? (
        <>
          <span className="text-xs text-muted-foreground">Forget it? It won't resume; its conversations stay on disk.</span>
          <Button size="xs" variant="destructive" disabled={Boolean(busy)} onClick={() => act('forget')}>Forget</Button>
          <Button size="xs" variant="outline" disabled={Boolean(busy)} onClick={() => setAsking(false)}>Keep</Button>
        </>
      ) : (
        <>
          <Button size="xs" variant="outline" disabled={Boolean(busy)} onClick={() => act('resume')}>{busy === 'resume' ? 'Resuming…' : 'Resume'}</Button>
          <Button size="xs" variant="ghost" disabled={Boolean(busy)} onClick={() => setAsking(true)}>Forget</Button>
        </>
      )}
      {error && <p className="basis-full text-xs text-destructive">{error}</p>}
    </div>
  );
}

function FleetCells({ fleet, name, spinner, collapsed, onToggle, onSnooze, onSchedule, onArm, inNeeds, canTakeOff, nothingRunning, onAddToNeeds, onRemoveFromNeeds, onUrgent, now, edge }) {
  const span = fleet.agents.length;
  const movable = fleet.id && !fleet.overlord;
  // A suspended fleet has no tab to rename until it resumes.
  const renamable = canRename(fleet);
  const pad = collapsed ? 'py-1.5' : 'py-3';
  const [renaming, setRenaming] = useState(false);
  const doneRenaming = useCallback(() => setRenaming(false), []);
  return (
    <>
      <TableCell rowSpan={span} className={cn('num w-14 align-top tabular-nums text-muted-foreground', pad, edge)}>
        <span className="inline-flex items-center">
          {movable ? (
            <span className="grip -ml-1 mr-0.5 inline-flex cursor-grab text-muted-foreground/50 hover:text-foreground" title="Drag to change its priority" onPointerDown={() => onArm(true)} onPointerUp={() => onArm(false)}>
              <GripVertical className="size-4" />
            </span>
          ) : <span className="mr-0.5 inline-block w-4" />}
          {fleet.priority ?? ''}
        </span>
      </TableCell>
      <TableCell rowSpan={span} className={cn('fleet w-[24%] min-w-44 align-top whitespace-normal', pad)}>
        {renaming ? (
          <RenameForm fleet={fleet} onDone={doneRenaming} className="pl-11" />
        ) : (
        <div className="flex min-w-0 items-center gap-1">
          <Toggle collapsed={collapsed} onToggle={onToggle} name={name} />
          <FleetMark spinner={spinner} snooze={fleet.snooze} />
          {fleet.id
            ? <a className="name-text truncate font-medium hover:underline" href={`#/fleet/${fleet.id}`}>{name}</a>
            : <span className="name-text truncate font-medium text-muted-foreground">{name}</span>}
          {renamable && (
            <Button variant="ghost" size="icon-xs" className="shrink-0 text-muted-foreground/60 hover:text-foreground" aria-label={`Rename ${name}`} title="Rename this fleet" onClick={() => setRenaming(true)}>
              <Pencil />
            </Button>
          )}
          <AddToNeeds fleet={fleet} name={name} inNeeds={inNeeds} canTakeOff={canTakeOff} nothingRunning={nothingRunning} onAdd={onAddToNeeds} onRemove={onRemoveFromNeeds} compact />
          <UrgentToggle fleet={fleet} onUrgent={onUrgent} compact />
          {fleet.files?.length > 0 && <FilesChip fleet={fleet} />}
          {collapsed && <JobMark fleet={fleet} />}
          {collapsed && fleet.snooze && <SnoozeBadge>{snoozedUntil(fleet.snooze.until).replace('snoozed ', '')}</SnoozeBadge>}
          {collapsed && fleet.suspended && <SnoozeBadge>{fleet.suspended.wake == null ? 'suspended' : resumesAt(fleet.suspended.wake)}</SnoozeBadge>}
        </div>
        )}
        {!collapsed && (
          <div className="mt-1 space-y-1 pl-11 text-xs text-muted-foreground">
            {fleet.snooze && <SnoozeBadge>{snoozedUntil(fleet.snooze.until)}</SnoozeBadge>}
            <JobBadges fleet={fleet} />
            {fleet.suspended && <SnoozeBadge>suspended {resumesAt(fleet.suspended.wake)}</SnoozeBadge>}
            {fleet.suspended && <p>was #{fleet.suspended.priority} · closed {agoText(fleet.suspended.suspended_at, now)}</p>}
            <p>{sizeOf(fleet)}</p>
            <p className="folder break-all">{shortFolder(fleet.agents[0]?.folder)}</p>
            {movable && (
              <Button size="xs" variant="outline" className="mt-1" onClick={() => onSnooze(fleet)}>
                <MoonStar />{fleet.snooze ? 'Wake or change' : 'Snooze'}
              </Button>
            )}
            {movable && fleet.agents.some(isAgent) && (
              <Button size="xs" variant="outline" className="mt-1 ml-1.5" title="Send this chat, or a branch of it, a message again and again" onClick={() => onSchedule(fleet)}>
                <CalendarClock />Schedule
              </Button>
            )}
            {fleet.suspended && <SuspendedActions fleet={fleet} />}
          </div>
        )}
      </TableCell>
    </>
  );
}

function AgentRow({ fleet, agent, index, name, collapsed, onToggle, onSnooze, onSchedule, onCloseFleet, onArm, answered, onGotIt, onReplying, needing, wakes, onAddToNeeds, onRemoveFromNeeds, onUrgent, spinners, sent, now }) {
  // A box left with a draft in it opens again with it.
  const [writing, setWriting] = useState(() => Boolean(drafts.get(draftKey(agent.address))));
  const question = fleet.snooze || fleet.suspended ? null : questionOf(fleet, agent, answered);
  const { line, from } = rowStanding(fleet, agent, index, question);
  const latest = from === agent ? agent.latest : from.reply.text;
  // An agent between turns says its question at the end of its message: show it once, set apart.
  const shown = question && agent.latest === agent.reply?.text ? withoutQuestion(agent.latest) : latest;
  const canMessage = Boolean(fleet.id) && isAgent(agent) && !fleet.overlord;
  const quiet = fleet.snooze || fleet.suspended;
  const last = index === fleet.agents.length - 1;
  const pad = collapsed ? 'py-1.5' : 'py-3';
  return (
    <TableRow data-address={agent.address} className={cn('hover:bg-transparent has-aria-expanded:bg-transparent', !last && 'border-dashed', quiet && 'text-muted-foreground')}>
      {index === 0 && (
        <FleetCells fleet={fleet} name={name} spinner={spinners?.get(fleet.id ?? fleet.key)} collapsed={collapsed} onToggle={onToggle} onSnooze={onSnooze} onSchedule={onSchedule} onArm={onArm} inNeeds={needing?.has(fleet.id)} canTakeOff={needing?.get(fleet.id)?.canTakeOff} nothingRunning={needing?.get(fleet.id)?.nothingRunning} onAddToNeeds={onAddToNeeds} onRemoveFromNeeds={onRemoveFromNeeds} onUrgent={onUrgent} now={now} edge={edgeOf(fleet, agent, wakes?.get(agent.address))} />
      )}
      <TableCell className={cn('who w-[22%] min-w-44 align-top whitespace-normal', pad)}>
        <StatePills agent={agent} snoozed={Boolean(quiet)} wake={wakes?.get(agent.address)} now={now} />
        <div className="mt-0.5 text-xs text-muted-foreground">
          <span className="font-mono">{agent.address}</span> · {kindOf(agent)} · {agent.role}
        </div>
        {index === 0 && <BlockedWorkers fleet={fleet} />}
      </TableCell>
      {collapsed ? (
        <TableCell className={cn('latest compact w-full max-w-0 align-top text-muted-foreground', line ? 'whitespace-normal' : 'truncate', pad)} title={question ?? ([line, latest].filter(Boolean).join('\n\n'))}>
          {fleet.suspended && <span className="italic">Closed. Resume reopens its conversation.</span>}
          {!fleet.suspended && (question
            ? <><Badge className="mr-1.5 border-transparent bg-warning text-white">Question</Badge><span className="text-foreground">{firstLine(question)}</span></>
            : line ? <span className="standing text-foreground">{line}</span>
            : latest ? firstLine(latest) : <span className="italic">No message on its screen</span>)}
        </TableCell>
      ) : (
        <TableCell className={cn('latest w-full max-w-0 align-top whitespace-normal', pad)}>
          {question && <QuestionCallout question={question} from={agent.address} onGotIt={() => onGotIt(agent)} />}
          {line && <p className="standing mb-1.5 font-medium">{line}</p>}
          {from !== agent && (
            <p className="said-by text-xs text-muted-foreground">
              <span className="font-mono">{from.address}</span> · {from.name ?? kindOf(from)} · {agoText(from.reply.at, now)}
            </p>
          )}
          {fleet.suspended ? (
            <p className="italic text-muted-foreground">
              Closed. Resume reopens this {kindOf(agent)} conversation in a new tab at #{fleet.suspended.priority}, as it was.
              Workers and services it had started don't come back.
            </p>
          ) : shown ? <LatestMessage key={`${from.address}:${from.turn}`} text={shown} from={from.address} /> : !question && <LatestMessage text={null} />}
          {fleet.overlord && index === 0 && (
            <MessageBox
              agent={agent}
              sent={sent.filter((m) => !m.to || m.to === agent.address)}
              placeholder="Message the Robot Overlord. ⌘ Enter sends."
              now={now}
              onSending={(_text, id) => onReplying(agent, id)}
            />
          )}
          {canMessage && (writing ? (
            <MessageBox
              address={agent.address}
              agent={agent}
              sent={sent.filter((m) => m.to === agent.address)}
              placeholder={`Message ${agent.address}, as if typed in its tab. ⌘ Enter sends.`}
              now={now}
              onSending={(_text, id) => onReplying(agent, id)}
              autoFocus
              onClose={() => setWriting(false)}
            />
          ) : (
            <Button
              size="icon-sm"
              variant="outline"
              className="mt-2 rounded-full"
              aria-label={`Message ${agent.address}`}
              title="Write to it"
              onClick={() => setWriting(true)}
            >
              <QuoteBubble className="size-4" />
            </Button>
          ))}
        </TableCell>
      )}
      {index === 0 && (
        <TableCell rowSpan={fleet.agents.length} className={cn('close-cell w-px pr-1 pl-0 text-right align-top', collapsed ? 'py-1' : 'py-2')}>
          <CloseFleetButton fleet={fleet} onCloseFleet={onCloseFleet} size="icon-xs" />
        </TableCell>
      )}
    </TableRow>
  );
}

// What a fleet's drag carries, so the page takes only its own drags, not
// files or text dragged in.
const FLEET_DRAG = 'application/x-overlord-fleet';

// The movable fleets in the table, in order, with where each is on the screen.
function placesIn(table, fleets) {
  const movable = new Map(fleets.filter((f) => f.id && !f.overlord).map((f) => [f.id, f]));
  return [...table.querySelectorAll('tbody[data-fleet]')].flatMap((el) => {
    const fleet = movable.get(el.dataset.fleet);
    if (!fleet) return [];
    const { top, bottom } = el.getBoundingClientRect();
    return [{ id: fleet.id, priority: fleet.priority, top, bottom }];
  });
}

// One fleet: a group of rows that drags as one by the handle in its # cell.
function FleetGroup({ fleet, drag, view, onOpen, ...rest }) {
  const [armed, setArmed] = useState(false);
  const key = fleet.id ?? fleet.key;
  const name = fleetName(fleet);
  const collapsed = view.isCollapsed(key);
  const where = drag.target?.id === fleet.id ? drag.target.where : null;
  return (
    <TableBody
      data-fleet={fleet.id ?? undefined}
      className={cn(
        'fleet-group border-b last:border-b-0 [&_tr:last-child]:border-0',
        fleet.id && 'openable cursor-pointer hover:bg-muted/40',
        drag.moving === fleet.id && 'moving',
        where && `drop-${where}`,
      )}
      draggable={armed}
      onClick={(e) => fleet.id && opensFleet(e) && onOpen(fleet)}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', fleet.id);
        e.dataTransfer.setData(FLEET_DRAG, fleet.id);
        drag.start(fleet, e.currentTarget.closest('table'));
      }}
      onDragEnd={() => {
        setArmed(false);
        drag.end();
      }}
    >
      {fleet.agents.map((agent, i) => (
        <AgentRow
          key={agent.address}
          fleet={fleet}
          agent={agent}
          index={i}
          name={name}
          collapsed={collapsed}
          onToggle={() => view.toggle(key)}
          onArm={setArmed}
          {...rest}
        />
      ))}
    </TableBody>
  );
}

// Every fleet by priority, the overlord's own first; then agents outside any
// tab. Drag a fleet by its handle to change its priority; click a row to
// open its fleet.
export function FleetTable({ loaded, fleets, elsewhere, sent, onSnooze, onSchedule, onCloseFleet, answered, onGotIt, onReplying, needing, wakes, onAddToNeeds, onRemoveFromNeeds, onUrgent, spinners, showStanding, onMove, onOpen, view, now }) {
  // { fleet, table } while a fleet is dragged; the gap it would go to.
  const [moving, setMoving] = useState(null);
  const [target, setTarget] = useState(null);
  const latest = useRef(null);
  latest.current = { fleets, onMove };
  const drag = {
    moving: moving?.fleet.id ?? null,
    target,
    start: (fleet, table) => setMoving({ fleet, table }),
    end: () => {
      setMoving(null);
      setTarget(null);
    },
  };
  // While a fleet is dragged the whole page takes the drop, so it needn't
  // land on a row: the pointer picks the nearest gap between fleets, even
  // over the overlord's row, the header or the page around the table, and
  // the line shows the gap (none where the fleet would stay put).
  useEffect(() => {
    if (!moving) return undefined;
    let found = null;
    const ours = (e) => [...(e.dataTransfer?.types ?? [])].includes(FLEET_DRAG);
    const over = (e) => {
      if (!ours(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const next = dropTarget(placesIn(moving.table, latest.current.fleets), moving.fleet.id, e.clientY);
      found = next;
      setTarget((shown) => (shown?.id === next?.id && shown?.where === next?.where ? shown : next));
    };
    const drop = (e) => {
      if (!ours(e)) return;
      e.preventDefault();
      const fleet = latest.current.fleets.find((f) => f.id === moving.fleet.id);
      if (found && fleet) latest.current.onMove(fleet, found.at);
      setMoving(null);
      setTarget(null);
    };
    document.addEventListener('dragover', over);
    document.addEventListener('drop', drop);
    return () => {
      document.removeEventListener('dragover', over);
      document.removeEventListener('drop', drop);
    };
  }, [moving]);
  // Fleets starting, ending or moving glide the others into place, but not
  // while a row is being dragged, where rows must stay where the pointer is.
  const [animated, animate] = useSlide();
  useEffect(() => animate(!moving), [moving, animate]);
  const outside = elsewhere.map((a) => ({ id: null, key: a.address, priority: null, name: null, snooze: null, workers: 0, agents: [a] }));
  const groups = [...fleets, ...outside];
  return (
    <Table className={cn('fleets min-w-[760px]', moving && 'dragging')} ref={animated}>
      <TableHeader>
        <TableRow className="hover:bg-transparent [&>th]:h-9 [&>th]:text-xs [&>th]:font-medium [&>th]:text-muted-foreground">
          <TableHead className="pl-3">#</TableHead>
          <TableHead>Fleet</TableHead>
          <TableHead>Lead</TableHead>
          <TableHead>{showStanding ? 'Where it stands' : 'Latest message'}</TableHead>
          <TableHead><span className="sr-only">Close</span></TableHead>
        </TableRow>
      </TableHeader>
      {groups.length ? (
        groups.map((fleet) => (
          <FleetGroup
            key={fleet.id ?? fleet.key}
            fleet={fleet}
            drag={drag}
            view={view}
            onOpen={onOpen}
            sent={sent}
            onSnooze={onSnooze}
            onSchedule={onSchedule}
            onCloseFleet={onCloseFleet}
            answered={answered}
            onGotIt={onGotIt}
            onReplying={onReplying}
            needing={needing}
            wakes={wakes}
            onAddToNeeds={onAddToNeeds}
            onRemoveFromNeeds={onRemoveFromNeeds}
            onUrgent={onUrgent}
            spinners={spinners}
            now={now}
          />
        ))
      ) : (
        <TableBody><TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">{loaded ? 'No fleets to show' : 'Loading…'}</TableCell></TableRow></TableBody>
      )}
    </Table>
  );
}
