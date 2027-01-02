import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { FleetTable } from './FleetTable.jsx';
import { FleetView } from './FleetView.jsx';
import { movedTo } from './order.js';
import { useView } from './view.js';
import { post } from './format.js';
import { SnoozeDialog } from './SnoozeDialog.jsx';
import { CloseDialog } from './CloseDialog.jsx';
import { agoText, ago, blockedWorkers, isNew, isStuck, shortFolder } from './format.js';
import { useBoard, useNow } from './useBoard.js';
import { aiStatus, Filters, useFilters } from './filters.jsx';
import { applyFilters, stateCounts } from './filtering.js';
import { NeedsYou, useOpened } from './NeedsYou.jsx';
import { FocusView } from './Focus.jsx';
import { atDeadline, beginDelivery, deliveryStatus, savedDeliveries, saveDeliveries, settleDelivery, syncDeliveries } from './deliveries.js';
import { ANSWER_WAIT_MS } from './focus.js';
import { RecentlyClosed } from './RecentlyClosed.jsx';
import { Scheduled } from './Scheduled.jsx';
import { JobDialog } from './JobForm.jsx';
import { EmailTriggers, TriggerDialog } from './EmailTriggers.jsx';
import { troubles } from './troubles.js';
import { TopBar } from './TopBar.jsx';
import { useAnswered } from './answered.js';
import { useUrgent } from './Urgent.jsx';
import { withoutStanding } from './standing.js';
import { spinnerOf } from './working.js';
import { addedRecord, canGotIt, keepShown, leftOut, needsYou, removable, repliedKey, sinceCleared, waitsOnUser, withNothingRunning, withoutProgress } from './question.js';
import { hideNeedless, onlyNew, ShowMenu } from './ShowMenu.jsx';

// "Needs you" entries shown and not yet dealt with, kept across reloads.
const SHOWN = 'overlord-board.shown';
function loadShown() {
  try {
    return JSON.parse(localStorage.getItem(SHOWN)) ?? [];
  } catch {
    return [];
  }
}

// One figure in the summary under the page's title.
function Stat({ value, label, dot, tone }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', tone)}>
      {dot && <span aria-hidden="true" className={cn('size-2 rounded-full', dot)} />}
      <span className="font-semibold tabular-nums text-foreground">{value}</span>
      {label}
    </span>
  );
}

function Programs({ programs, now }) {
  if (!programs.length) return null;
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle>Programs outside any tab</CardTitle>
        <CardDescription>Left running by a finished task, perhaps. Ask the Robot Overlord to stop any you don't need.</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent [&>th]:h-9 [&>th]:text-xs [&>th]:text-muted-foreground"><TableHead className="pl-4">Terminal</TableHead><TableHead>Running for</TableHead><TableHead>Folder</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {programs.map((p) => (
              <TableRow key={p.address}>
                <TableCell className="pl-4"><span className="font-mono">{p.address}</span> <span className="text-xs text-muted-foreground">{p.name || p.app || ''}</span></TableCell>
                <TableCell>{ago(p.since_ms, now)}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{shortFolder(p.folder)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function About() {
  return (
    <details className="text-sm text-muted-foreground [&_p]:my-2 [&_p]:max-w-[75ch]">
      <summary className="cursor-pointer select-none">About this page</summary>
      <p>
        Each Herdr tab is a fleet: an orchestrator with its workers, or a one-off Claude or Codex
        session, which is a fleet of one. Fleet 0 is the Robot Overlord's own: it leads from its tab, and the board
        server is its worker. The Lead column shows each fleet's lead; workers belong to their lead and are only
        counted, except one blocked on a prompt, such as an approval: its fleet's row says so, and "Needs you" and
        focus mode list it for you to answer. "Where it stands" is one line about the whole fleet, which Claude Haiku writes
        from the latest messages of everyone in it. The spinner turns while an agent works, or while the fleet waits for
        something that runs by itself, such as a build or another fleet's work. Turn off "AI status" above the table to see each lead's latest message
        instead. Fleets follow your tab order, which is your priority order. The page updates by itself whenever an
        agent or a tab changes.
      </p>
      <p>
        An unread reply is new until you read it or press Got it. Snooze keeps the fleet open. A snoozed tab has a name starting with
        "..." and its wake date, such as "...7/14 9am, glaze samples"; "..." alone means until you wake it. When the time
        comes, its name goes back and the fleet returns to "Needs you", even if you already marked its answer Got it. An agent that's still working can
        appear with its next answer when it stops.
        Snooze a fleet from the table or its focus card, and wake it from the table. You can also ask the Robot
        Overlord or rename the tab yourself.
      </p>
      <p>
        "Needs you" includes fleets with nothing running and orders them by priority, with urgent fleets first.
        A fleet with work of its own or a scheduled job with a next run does not get a Nothing running card.
        Focus goes through the same list one card at a time. If nothing is running after Got it, focus stays on the
        fleet so you can send a message, snooze it, or close it.
      </p>
      <p>
        Write to the Robot Overlord in the box under its latest message, and to any other fleet's lead with its
        Message button: your words reach it as if typed in its tab. Drag a fleet by its handle (⠿) to change its
        priority, which moves its tab too: it goes where the line shows, wherever on the page you let go. Mark a fleet as urgent with the siren by its name.
        A new question, answer, wake reminder, prompt or error from it can interrupt Focus. If you're deciding What's next? on an urgent card, you finish that decision first.
        The banner names where Focus goes next. Click a row to open its fleet. A fleet that closes, however it closed, is
        listed under "Recently closed" until you reopen or forget it; Reopen brings it back at the top, on the same
        conversations.
      </p>
      <p>
        A scheduled job sends the same message to one chat at the times you choose, such as a brief every weekday
        morning, or a check on a release every two hours. They're on the Triggers page, in the bar at the top. Start
        one there or with "+" (choose "On a schedule"), or from a fleet's Schedule button, in that chat or a branch of
        it. Jobs run while this Mac is awake and the stable board
        is up; after a gap, a job runs once.
      </p>
      <p>
        An email trigger, on the same page, starts a fleet for each email that comes from the sender you name
        with the words you choose in its subject, such as a build notification. The board reads your Outlook mail every five
        minutes while a trigger is on, through Claude's Microsoft 365 connector when enabled in the board config.
      </p>
    </details>
  );
}

// Which page shows: all fleets, the triggers ("#/triggers"), one fleet
// ("#/fleet/<tab id>"), or focus mode ("#/focus"). A file's own tab is main.jsx's.
function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const onHash = () => {
      setHash(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return hash;
}

const orderOf = (fleets) => fleets.map((f) => f.id).join(' ');

// A move shows at once; the board's own order replaces it when it arrives.
function useMoves(serverFleets) {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (pending && orderOf(serverFleets) === orderOf(pending.fleets)) setPending(null);
  }, [serverFleets, pending]);
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setTimeout(() => setPending(null), 15_000);
    return () => clearTimeout(timer);
  }, [pending]);
  async function move(fleet, at) {
    setError(null);
    setPending({ fleets: movedTo(serverFleets, fleet.id, at) });
    try {
      await post('/api/place', { address: fleet.agents[0].address, at });
    } catch (e) {
      setPending(null);
      setError(`Couldn't move "${fleet.name}": ${e.message}`);
    }
  }
  return { fleets: pending?.fleets ?? serverFleets, move, error };
}

export default function App() {
  const { data, live, error, update } = useBoard();
  const settings = data?.settings;
  const now = useNow();
  const [snoozing, setSnoozing] = useState(null);
  const [closing, setClosing] = useState(null);
  // The job form: { fleet } to schedule one from its chat, { job } to edit one.
  const [scheduling, setScheduling] = useState(null);
  const scheduleFrom = useCallback((fleet) => setScheduling({ fleet }), []);
  // The email trigger form: { trigger } to edit one, {} for a new one.
  const [triggering, setTriggering] = useState(null);
  // Goes up each time "New job" is pressed, which opens the top bar's form.
  const [newJob, setNewJob] = useState(0);
  const [filters, setFilters] = useFilters();
  const view = useView();
  const hash = useHash();
  const route = hash.match(/^#\/fleet\/(.+)$/)?.[1] ?? null;
  const moves = useMoves(data?.fleets ?? []);

  const { answered, answering, gotIt, takeOff, handle, rememberRead } = useAnswered();
  const { fleets: marked, mark: onUrgent } = useUrgent(moves.fleets);
  // The user's two settings for what "Needs you" and focus mode leave out.
  const hide = { hideNeedless: hideNeedless.use() === 'on' };
  const recent = onlyNew.use() === 'on' ? sinceCleared(marked, answered) : marked;
  const needing = hide.hideNeedless ? withoutProgress(recent) : recent;
  const showStanding = aiStatus.use() === 'on';
  const fleets = showStanding ? needing : withoutStanding(needing);
  const awake = fleets.filter((f) => !f.snooze);
  const agentsAwake = [...awake.flatMap((f) => f.agents), ...(data?.elsewhere ?? [])];
  const working = agentsAwake.filter((a) => a.state === 'working').length;
  const stuck = agentsAwake.filter(isStuck).length + awake.flatMap(blockedWorkers).length;
  const suspended = data?.suspended ?? [];
  const snoozed = fleets.length - awake.length;
  const all = { fleets, suspended, elsewhere: data?.elsewhere ?? [] };
  const shown = applyFilters(all, filters);

  const sent = data?.messages ?? [];
  // A reply is hidden during delivery and until its agent starts or has
  // had 30 seconds to start. A failed request leaves the entry available again.
  const [deliveries, setDeliveries] = useState(() => savedDeliveries(sessionStorage));
  const [deliveryClock, setDeliveryClock] = useState(Date.now);
  const leads = new Map(needing.flatMap((fleet) => fleet.agents).map((agent) => [agent.address, repliedKey(agent)]));
  const { replied, stalled, hidden, nextCheck } = deliveryStatus(deliveries, leads, answering, deliveryClock);
  useEffect(() => {
    if (!Number.isFinite(nextCheck)) return undefined;
    return atDeadline(nextCheck, setDeliveryClock);
  }, [nextCheck]);
  useEffect(() => {
    if (data) setDeliveries((old) => syncDeliveries(old, leads));
  }, [data, deliveries]);
  useLayoutEffect(() => {
    saveDeliveries(sessionStorage, deliveries);
  }, [deliveries]);
  const effectiveAnswered = new Set([...answered, ...hidden]);
  // What "Needs you" has shown and the user hasn't dealt with: it stays.
  const [listed, setListed] = useState(loadShown);
  const kept = data ? keepShown(needsYou(needing, answered, replied, hide), listed, needing, answered, { ...hide, hidden }) : null;
  const needs = withNothingRunning(kept?.needs ?? [], needing, replied, data?.jobs, stalled, effectiveAnswered);
  const wakes = new Map(needs.filter((need) => need.woken).map((need) => [need.agent.address, need.why]));
  const fresh = agentsAwake.filter((agent) => isNew(agent, wakes.get(agent.address))).length;
  const fleetNeeds = new Map();
  for (const { fleet, why } of needs) {
    const entry = fleetNeeds.get(fleet.id) ?? { canTakeOff: false, nothingRunning: false };
    entry.canTakeOff ||= canGotIt(why);
    entry.nothingRunning ||= why === 'idle';
    fleetNeeds.set(fleet.id, entry);
  }
  const showMenu = <ShowMenu hidden={hide.hideNeedless ? leftOut(fleets, answered, replied) : []} />;
  const { opened, unfold } = useOpened(needs, Boolean(data));
  const keep = kept && JSON.stringify(kept.shown);
  useEffect(() => {
    if (keep == null) return;
    localStorage.setItem(SHOWN, keep);
    if (keep !== JSON.stringify(listed)) setListed(JSON.parse(keep));
  }, [keep]);
  // "Add to Needs you" on a fleet's page: its lead stays listed until "Got it" or a reply.
  const addToNeeds = useCallback((fleet) => {
    const lead = fleet.agents[0];
    if (lead) setListed((old) => [...old, addedRecord(lead, Date.now())]);
  }, []);
  // The same button pressed again: the fleet's entries leave the list, folded.
  const removeFromNeeds = (fleet) => {
    const entries = removable(needs, fleet.id);
    for (const { agent } of entries) unfold(agent.address, false);
    takeOff(entries);
  };
  // What each fleet's spinner in the table says: from every lead, also
  // those the filters hide.
  const waiting = new Set(needs.filter(waitsOnUser).map((need) => need.fleet.id));
  const spinners = new Map([
    ...fleets.map((fleet) => [fleet.id, spinnerOf(fleet, waiting, fleets)]),
    ...all.elsewhere.map((agent) => [agent.address, spinnerOf({ agents: [agent] })]),
  ]);
  // The browser tab shows how many fleets need the user, so a glance at the tab bar is enough.
  useEffect(() => {
    document.title = needs.length ? `(${needs.length}) Overlord Board` : 'Overlord Board';
  }, [needs.length]);
  const openSnooze = (fleet) => setSnoozing(needing.find(({ id }) => id === fleet.id) ?? fleet);
  const [handledFleet, setHandledFleet] = useState(null);
  const dialog = (
    <>
      <SnoozeDialog fleet={snoozing} onClose={() => setSnoozing(null)} onSnoozed={(fleet) => { setHandledFleet({ id: fleet.id }); return rememberRead(fleet); }} />
      <JobDialog target={scheduling} starters={settings?.starters.fleetJob} onClose={() => setScheduling(null)} />
      {settings?.emailEnabled && <TriggerDialog target={triggering} starters={settings.starters.email} fleets={fleets} onClose={() => setTriggering(null)} />}
      {/* A fleet closed from its own view leaves nothing to show: go back to all fleets. */}
      <CloseDialog fleet={closing} onClose={() => setClosing(null)} onClosed={(fleet) => { setHandledFleet({ id: fleet.id }); if (route) location.hash = '#/'; }} />
    </>
  );

  const onReplying = (agent, id, key) => {
    if (!agent) return undefined;
    const entryKey = key ?? needs.find((need) => need.agent.address === agent.address)?.key;
    const delivery = { key: entryKey, state: repliedKey(agent), until: Infinity, id };
    setDeliveries((old) => beginDelivery(old, agent.address, delivery));
    const settle = (until, marking) => setDeliveries((old) => settleDelivery(old, agent.address, id, until, marking));
    return {
      async delivered() {
        const until = Date.now() + ANSWER_WAIT_MS;
        settle(until, true);
        try {
          if (entryKey && !entryKey.endsWith('@idle') && !entryKey.endsWith('@stay')) await handle(entryKey);
        } catch {
          // The message was delivered even if the browser could not save its mark.
        } finally {
          settle(until);
        }
      },
      failed() { settle(null); },
    };
  };

  // "Needs you", in the top bar's dropdown on every page.
  const needsPanel = data && (
    <NeedsYou
      needs={needs}
      canFocus={needs.length > 0}
      showMenu={showMenu}
      quiet={`${working} working · ${snoozed} snoozed${suspended.length ? ` · ${suspended.length} suspended` : ''}`}
      opened={opened}
      unfold={unfold}
      sent={sent}
      now={now}
      onGotIt={gotIt}
      onReplying={onReplying}
      onSnooze={openSnooze}
      onCloseFleet={setClosing}
    />
  );

  // "#/scheduled" is where the jobs were before they shared a page.
  const onTriggers = hash === '#/triggers' || hash === '#/scheduled';
  // Every page has the bar on top.
  const frame = (page) => (
    <>
      <TopBar
        overlord={fleets.find((f) => f.overlord)}
        fleets={fleets}
        settings={settings}
        board={data?.board}
        live={live}
        update={update}
        loaded={Boolean(data)}
        needs={needs.length}
        needsPanel={needsPanel}
        failed={troubles(data)}
        page={onTriggers ? 'triggers' : route || hash === '#/focus' ? null : 'fleets'}
        newJob={newJob}
        onEmailTrigger={settings?.emailEnabled ? (start) => setTriggering({ start }) : null}
        sent={sent}
        now={now}
        onReplying={onReplying}
        focus={hash === '#/focus'}
      />
      {page}
    </>
  );

  if (hash === '#/focus') {
    return frame(
      <>
        <FocusView handledFleet={handledFleet} round={needs} showMenu={showMenu} fleets={needing} loaded={Boolean(data)} now={now} onGotIt={gotIt} onReplying={onReplying} onCloseFleet={setClosing} onSnooze={openSnooze} onUrgent={onUrgent} />
        {dialog}
      </>
    );
  }

  if (route) {
    return frame(
      <main>
        <FleetView
          fleet={data ? fleets.find((f) => f.id === route) : null}
          ticketLink={settings?.ticketLink}
          count={fleets.filter((f) => !f.overlord).length}
          spinner={spinners.get(route)}
          wakes={wakes}
          onSnooze={openSnooze}
          onSchedule={scheduleFrom}
          onCloseFleet={setClosing}
          onMove={moves.move}
          onUrgent={onUrgent}
          answered={effectiveAnswered}
          onGotIt={gotIt}
          onReplying={onReplying}
          inNeeds={fleetNeeds.has(route)}
          canTakeOff={fleetNeeds.get(route)?.canTakeOff}
          nothingRunning={fleetNeeds.get(route)?.nothingRunning}
          onAddToNeeds={addToNeeds}
          onRemoveFromNeeds={removeFromNeeds}
          now={now}
        />
        {!data && <p className="sub">Loading…</p>}
        {moves.error && <p className="error">{moves.error}</p>}
        {dialog}
      </main>
    );
  }

  if (onTriggers) {
    return frame(
      <main>
        <header>
          <h1 className="text-2xl font-semibold tracking-tight">Triggers</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">What starts agents by itself, while this Mac is awake.</p>
        </header>
        {settings?.emailEnabled && <EmailTriggers triggers={data.triggers} mail={data.mail} fleets={fleets} onNew={() => setTriggering({})} onEdit={(trigger) => setTriggering({ trigger })} now={now} />}
        <Scheduled jobs={data?.jobs ?? null} fleets={fleets} onNew={() => setNewJob((n) => n + 1)} onEdit={(job) => setScheduling({ job })} now={now} />
        {dialog}
      </main>
    );
  }

  return frame(
    <main>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Fleets</h1>
          {data && (
            <p className="lede mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
              <Stat value={stuck} label="blocked or in error" dot={stuck ? 'bg-destructive' : 'bg-muted-foreground/30'} tone={stuck ? 'text-destructive' : ''} />
              <Stat value={fresh} label="new for you" dot={fresh ? 'bg-info' : 'bg-muted-foreground/30'} />
              <Stat value={working} label="working" dot="bg-success" />
              <Stat value={snoozed} label={`snoozed${suspended.length ? `, ${suspended.length} suspended` : ''}`} />
              <Stat value={fleets.length} label={fleets.length === 1 ? 'fleet' : 'fleets'} />
            </p>
          )}
        </div>
        {data?.generatedAt && <p className="status text-xs text-muted-foreground">Updated {agoText(data.generatedAt, now)}</p>}
        {error && <p className="error basis-full text-sm text-destructive">Last refresh failed: {error}</p>}
      </header>

      <Card className="gap-0 py-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <h2 className="text-sm font-semibold">By priority, highest first</h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Filters filters={filters} onChange={setFilters} counts={stateCounts(all, filters)} snoozed={snoozed + suspended.length} />
            <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Rows">
              <Button size="xs" variant={view.allCollapsed ? 'secondary' : 'ghost'} aria-pressed={view.allCollapsed} onClick={() => view.setAll(true)}>Collapse all</Button>
              <Button size="xs" variant={view.allExpanded ? 'secondary' : 'ghost'} aria-pressed={view.allExpanded} onClick={() => view.setAll(false)}>Expand all</Button>
            </div>
          </div>
        </div>
        {moves.error && <p className="error px-4 pt-3 text-sm text-destructive">{moves.error}</p>}
        <FleetTable
          loaded={Boolean(data)}
          fleets={shown.fleets}
          elsewhere={shown.elsewhere}
          sent={sent}
          onSnooze={openSnooze}
          onSchedule={scheduleFrom}
          onCloseFleet={setClosing}
          answered={effectiveAnswered}
          onGotIt={gotIt}
          onReplying={onReplying}
          needing={fleetNeeds}
          wakes={wakes}
          onAddToNeeds={addToNeeds}
          onRemoveFromNeeds={removeFromNeeds}
          onUrgent={onUrgent}
          spinners={spinners}
          showStanding={showStanding}
          onMove={moves.move}
          onOpen={(fleet) => { location.hash = `#/fleet/${fleet.id}`; }}
          view={view}
          now={now}
        />
      </Card>

      <RecentlyClosed closed={data?.closed ?? []} now={now} />
      <Programs programs={data?.programs ?? []} now={now} />
      <About />
      {dialog}
    </main>
  );
}
