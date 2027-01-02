import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarClock, MessagesSquare, MoonStar, Pencil, RefreshCw, SquareTerminal } from 'lucide-react';
import { AddToNeeds } from './AddToNeeds.jsx';
import { UrgentToggle } from './Urgent.jsx';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { ago, isAgent, kindOf, shortFolder, snoozedUntil } from './format.js';
import { CloseFleetButton } from './CloseDialog.jsx';
import { FleetMark, fleetName, sizeOf } from './FleetTable.jsx';
import { LatestMessage } from './LatestMessage.jsx';
import { MessageBox } from './MessageBox.jsx';
import { StateDot, StatePills } from './StatePills.jsx';
import { agentTree } from './tree.js';
import { CopyButton, WrapCheckbox } from './Copy.jsx';
import { useWrap, wrapClass } from './wrap.js';
import { FileList } from './FileView.jsx';
import { questionOf, withoutQuestion } from './question.js';
import { QuestionCallout } from './Question.jsx';
import { EffortPicker } from './Effort.jsx';
import { RenameForm } from './Rename.jsx';
import { PromptAnswer } from './PromptAnswer.jsx';
import { Conversation } from './Conversation.jsx';
import { setting } from './setting.js';
import { JobBadges } from './Scheduled.jsx';

function ticketOf(fleet, link) {
  if (!link) return null;
  const fromTab = new RegExp(`^((?:${link.keyPattern}))\\b`, 'i');
  const fromFolder = new RegExp(`^((?:${link.keyPattern}))-`, 'i');
  const folder = (fleet.agents[0]?.folder ?? '').split('/').find((part) => fromFolder.test(part));
  const key = fleetName(fleet).match(fromTab)?.[1] ?? folder?.match(fromFolder)?.[1];
  return key?.toUpperCase() ?? null;
}

// What a terminal shows now, with recent history above it. Read again when
// the agent's state or turn changes, or on Refresh. `tabs`, when given, goes
// first in its toolbar.
export function Screen({ agent, tabs = null }) {
  const [screen, setScreen] = useState({ text: null, error: null, at: null });
  const pre = useRef(null);
  const wrap = useWrap();
  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/screen?address=${encodeURIComponent(agent.address)}`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || `The board said ${response.status}.`);
      setScreen({ text: body.text, error: null, at: Date.now() });
    } catch (e) {
      setScreen((s) => ({ ...s, error: e.message }));
    }
  }, [agent.address]);
  useEffect(() => {
    load();
  }, [load, agent.turn, agent.state, agent.since_ms]);
  useEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [screen.text, wrap]);
  const read = screen.at ? `${ago(screen.at)} ago`.replace('just now ago', 'just now') : null;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-3">
          {tabs}
          <span className="text-xs text-muted-foreground">{tabs ? (read ? `Read ${read}` : '') : `Its screen${read ? `, read ${read}` : ''}`}</span>
        </span>
        <span className="inline-flex items-center gap-2">
          <WrapCheckbox />
          <CopyButton text={() => screen.text ?? ''} label="Copy" />
          <Button size="xs" variant="outline" onClick={load}><RefreshCw />Refresh</Button>
        </span>
      </div>
      {screen.error && <p className="text-sm text-destructive">{screen.error}</p>}
      <pre ref={pre} className={cn('mt-1.5 max-h-[480px] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-snug', wrapClass(wrap))}>{screen.text ?? 'Reading…'}</pre>
    </div>
  );
}

// What an agent's card shows above the box to write to it, its conversation
// or its screen: one setting for the whole board.
const pane = setting('overlord-board.agent-pane', 'conversation');

function PaneTabs({ value }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={value} onValueChange={(v) => v && pane.set(v)} aria-label="Show">
      <ToggleGroupItem value="conversation"><MessagesSquare />Conversation</ToggleGroupItem>
      <ToggleGroupItem value="screen"><SquareTerminal />Screen</ToggleGroupItem>
    </ToggleGroup>
  );
}

// An agent in the fleet, lead or worker: its conversation or its screen, and
// a box to write to it.
function Lead({ fleet, agent, wake, answered, onGotIt, onReplying, now }) {
  const worker = !fleet.agents.includes(agent);
  const question = fleet.snooze ? null : questionOf(fleet, agent, answered);
  const shown = question && agent.latest === agent.reply?.text ? withoutQuestion(agent.latest) : agent.latest;
  const showing = pane.use();
  // Where the board can't read the conversation: what it last said.
  const latest = (shown || !question) && <div className="latest full min-w-0"><LatestMessage key={`${agent.address}:${agent.turn}`} text={shown} from={agent.address} open /></div>;
  return (
    <Card className="lead gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold">
            <span className="font-mono">{agent.address}</span> {agent.name ? `${agent.name} · ` : ''}{kindOf(agent)} · {worker ? `worker${agent.parent ? ` of ${agent.parent}` : ''}` : agent.role}
          </h2>
          {agent.title && <p className="text-xs text-muted-foreground">{agent.title}</p>}
        </div>
        <StatePills agent={agent} snoozed={Boolean(fleet.snooze)} wake={wake} now={now} />
      </div>
      {question && <QuestionCallout question={question} from={agent.address} onGotIt={() => onGotIt(agent)} />}
      {showing === 'screen' ? (
        <Screen agent={agent} tabs={<PaneTabs value="screen" />} />
      ) : (
        <div className="grid gap-2">
          <PaneTabs value="conversation" />
          <Conversation agent={agent} question={question} questionElsewhere now={now} contained fallback={latest} />
        </div>
      )}
      {agent.state === 'blocked' && agent.prompt && <PromptAnswer key={agent.prompt.signature} agent={agent} />}
      {isAgent(agent) && (
        <MessageBox
          address={agent.address}
          agent={agent}
          placeholder={fleet.overlord && !worker
            ? 'Message the Robot Overlord. ⌘ Enter sends.'
            : worker
              ? `Message ${agent.address} directly, as if typed in its pane. Its lead${agent.parent ? ` (${agent.parent})` : ''} won't know unless you tell it. ⌘ Enter sends.`
              : `Message ${agent.address}, as if typed in its tab. ⌘ Enter sends.`}
          now={now}
          onSending={(_text, id) => onReplying(agent, id)}
        />
      )}
    </Card>
  );
}

const ROLE = { lead: 'lead', worker: 'worker', pane: 'pane in the tab' };

function TreeNodes({ nodes, selected, onSelect, now }) {
  return (
    <ul>
      {nodes.map((node) => (
        <li key={node.address}>
          <div
            className={cn(
              'flex items-start gap-2 rounded-md border border-transparent hover:border-border',
              node.address === selected && 'border-info/50 bg-info/5',
            )}
          >
            <button
              type="button"
              className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-1 text-left text-sm"
              aria-pressed={node.address === selected}
              onClick={() => onSelect(node.address)}
            >
              <span className="font-mono">{node.address}</span>
              <span className="text-muted-foreground">{node.name ? `${node.name} · ` : ''}{kindOf(node)} · {ROLE[node.kind]}</span>
              <span className="inline-flex items-center gap-1.5"><StateDot state={node.state} />{node.state}</span>
              <span className="text-xs text-muted-foreground">for {ago(node.since_ms, now)}</span>
              {(node.msg || node.title) && <span className="basis-full pl-0.5 text-xs text-muted-foreground">{node.msg ?? node.title}</span>}
            </button>
            {/* The agent's settings, beside it. */}
            <span className="shrink-0 py-0.5 pr-1.5"><EffortPicker agent={node} /></span>
          </div>
          {node.children.length > 0 && <TreeNodes nodes={node.children} selected={selected} onSelect={onSelect} now={now} />}
        </li>
      ))}
    </ul>
  );
}

// Every terminal in the fleet, as who started whom. Leads side by side in
// one tab are peers under the fleet.
function AgentTree({ fleet, selected, onSelect, now }) {
  return (
    <Card className="gap-2 p-4">
      <h2 className="font-semibold">Agents</h2>
      <div className="tree">
        <div className="mb-1 text-sm font-semibold">{fleetName(fleet)} <span className="font-normal text-muted-foreground">{sizeOf(fleet)}</span></div>
        <TreeNodes nodes={agentTree(fleet)} selected={selected} onSelect={onSelect} now={now} />
      </div>
      <p className="text-xs text-muted-foreground">Click an agent to see what it last said, write to it, and watch its screen.</p>
    </Card>
  );
}

// A plain program in the fleet, such as a server or a shell: what it is and its screen.
function Worker({ agent, now }) {
  return (
    <Card className="lead gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold"><span className="font-mono">{agent.address}</span> {agent.name ? `${agent.name} · ` : ''}{kindOf(agent)}</h2>
          {agent.title && <p className="text-xs text-muted-foreground">{agent.title}</p>}
          <p className="text-xs break-all text-muted-foreground">{shortFolder(agent.folder)}</p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-sm">
          <StateDot state={agent.state} />{agent.state}
          <span className="text-xs text-muted-foreground">for {ago(agent.since_ms, now)}</span>
        </span>
      </div>
      {agent.msg && <p className="text-sm">Working: {agent.msg}</p>}
      {agent.state === 'blocked' && agent.prompt && <PromptAnswer key={agent.prompt.signature} agent={agent} />}
      <Screen agent={agent} />
    </Card>
  );
}

// One fleet in full: its leads with their messages and screens, its workers,
// and the controls for it.
export function FleetView({ fleet, ticketLink, count, spinner, wakes, onSnooze, onSchedule, onCloseFleet, answered, onGotIt, onReplying, onMove, onUrgent, inNeeds = false, canTakeOff = false, nothingRunning = false, onAddToNeeds, onRemoveFromNeeds, now }) {
  const [picked, setPicked] = useState(null);
  const [renaming, setRenaming] = useState(false);
  const doneRenaming = useCallback(() => setRenaming(false), []);
  if (!fleet) {
    return (
      <Card className="gap-2 p-4">
        <p>That fleet has ended, or its tab was closed.</p>
        <a href="#/" className="text-sm text-info hover:underline">Back to all fleets</a>
      </Card>
    );
  }
  const ticket = ticketOf(fleet, ticketLink);
  // The agent shown below the tree: the one picked, else the first lead.
  const everyone = [...fleet.agents, ...(fleet.worker_rows ?? [])];
  const selected = everyone.find((a) => a.address === picked) ?? fleet.agents[0];
  const movable = !fleet.overlord;
  return (
    <>
      <header className="relative">
        <a href="#/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />All fleets</a>
        <CloseFleetButton fleet={fleet} onCloseFleet={onCloseFleet} className="absolute top-0 right-0" />
        {renaming ? (
          <div className="mt-2 flex max-w-2xl items-start gap-2 pr-10">
            <span className="pt-1 text-2xl text-muted-foreground">#{fleet.priority}</span>
            <RenameForm fleet={fleet} onDone={doneRenaming} className="flex-1" />
          </div>
        ) : (
          <h1 className="group mt-2 flex items-center gap-1 pr-10 text-2xl font-semibold tracking-tight">
            <span><span className="font-normal text-muted-foreground">#{fleet.priority}</span> {fleetName(fleet)}</span>
            {spinner && <FleetMark spinner={spinner} />}
            {movable && (
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Rename" title="Rename this fleet" onClick={() => setRenaming(true)}>
                <Pencil />
              </Button>
            )}
          </h1>
        )}
        {fleet.standing && <p className="standing mt-1 text-sm">{fleet.standing.line}</p>}
        <p className="status mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          {fleet.snooze && <span className="inline-flex items-center gap-1 rounded-full border border-dashed px-2 text-xs"><MoonStar className="size-3" />{snoozedUntil(fleet.snooze.until)}</span>}
          <JobBadges fleet={fleet} />
          <span>{sizeOf(fleet)}</span>
          <span>· {shortFolder(fleet.agents[0]?.folder)}</span>
          {ticket && <a className="text-info hover:underline" href={`${ticketLink.baseUrl}${encodeURIComponent(ticket)}`} target="_blank" rel="noreferrer">· {ticket}{ticketLink.label ? ` in ${ticketLink.label}` : ''}</a>}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <AddToNeeds fleet={fleet} name={fleetName(fleet)} inNeeds={inNeeds} canTakeOff={canTakeOff} nothingRunning={nothingRunning} onAdd={onAddToNeeds} onRemove={onRemoveFromNeeds} />
          <UrgentToggle fleet={fleet} onUrgent={onUrgent} />
          {movable && <Button size="sm" variant="outline" onClick={() => onSnooze(fleet)}><MoonStar />{fleet.snooze ? 'Wake or change' : 'Snooze'}</Button>}
          {movable && fleet.agents.some(isAgent) && <Button size="sm" variant="outline" title="Send this chat, or a branch of it, a message again and again" onClick={() => onSchedule(fleet)}><CalendarClock />Schedule</Button>}
          {movable && (
            <label className="inline-flex items-center gap-2 text-sm text-muted-foreground">
              Priority
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground shadow-xs dark:bg-input/30"
                value={fleet.priority}
                onChange={(e) => onMove(fleet, Number(e.target.value))}
              >
                {Array.from({ length: count }, (_, i) => i + 1).map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
          )}
        </div>
      </header>
      <AgentTree fleet={fleet} selected={selected.address} onSelect={setPicked} now={now} />
      <FileList fleet={fleet} now={now} />
      {fleet.agents.includes(selected) || isAgent(selected)
        ? <Lead key={selected.address} fleet={fleet} agent={selected} wake={wakes.get(selected.address)} answered={answered} onGotIt={onGotIt} onReplying={onReplying} now={now} />
        : <Worker key={selected.address} agent={selected} now={now} />}
    </>
  );
}
