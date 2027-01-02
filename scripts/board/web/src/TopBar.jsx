import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { activity, dismissFailure, subscribe } from './activity.js';
import { LatestMessage } from './LatestMessage.jsx';
import { MessageBox } from './MessageBox.jsx';
import { NewTask } from './NewTask.jsx';
import { Bell, BellDot, ChevronDown, Crosshair, Loader2, Plus, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { StatePills } from './StatePills.jsx';
import { QuoteBubble } from './QuoteBubble.jsx';

// A bar on every page that stays at the top as the page scrolls. The robot
// (with a quote bubble) opens a box to ask the Robot Overlord anything, under its latest message;
// "+" opens a form that starts one, the links go to the board's two main
// pages, and "N need you" drops down the list of what waits on the user. One
// panel at a time. `page` is the one shown ('fleets', 'triggers' or null),
// and a new `newJob` opens the form set to run on a schedule. `failed` lists the
// jobs and triggers in trouble, each { name, text }.
export function TopBar({ overlord, fleets, settings, board, live, update, loaded, needs, needsPanel, failed: troubled = [], page = null, newJob = 0, onEmailTrigger, sent, now, onReplying, focus = false }) {
  const [panel, setPanel] = useState(null);
  const open = panel !== null;
  const startingNew = panel === 'new' || panel === 'new-job';
  const setOpen = (on) => setPanel(on ? panel : null);
  const toggle = (which) => setPanel(panel === which ? null : which);
  const bar = useRef(null);
  useEffect(() => {
    if (newJob) setPanel('new-job');
  }, [newJob]);
  // Its height, as --topbar-h, for what sticks just under it.
  useEffect(() => {
    const el = bar.current;
    if (!el) return undefined;
    const set = () => document.documentElement.style.setProperty('--topbar-h', `${el.offsetHeight}px`);
    set();
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // Escape or a click anywhere else closes it.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    // A menu opened from the panel is drawn outside the bar, but is part of it.
    const onDown = (e) => !bar.current?.contains(e.target) && !e.target.closest?.('[data-slot="dropdown-menu-content"]') && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  const { running, failed } = useSyncExternalStore(subscribe, activity);
  const me = overlord?.agents[0];
  return (
    <div className="topbar sticky top-0 z-20 border-b bg-background/85 backdrop-blur-md" ref={bar}>
      <div className="mx-auto flex max-w-[1280px] items-center gap-2 px-5 py-2 text-sm max-lg:flex-wrap">
        <Button variant="outline" className="ask h-9 gap-1 rounded-full pr-3 pl-1" aria-label="Ask the Robot Overlord" aria-expanded={panel === 'ask'} onClick={() => toggle('ask')} title="Ask the Robot Overlord">
          <img src="/favicon.svg" alt="" width="28" height="28" className="size-7" />
          <QuoteBubble className="size-5" />
        </Button>
        <Button disabled={!settings} size="icon" className="new-task rounded-full" aria-label="New fleet" aria-expanded={startingNew} onClick={() => setPanel(startingNew ? null : 'new')} title="Start a new fleet for a task">
          <Plus />
        </Button>
        <nav className="flex items-center gap-1" aria-label="Pages">
          <Button asChild variant="ghost" className={cn('home h-9 px-3', page === 'fleets' ? 'bg-muted text-foreground' : 'text-muted-foreground')}>
            <a href="#/" aria-current={page === 'fleets' ? 'page' : undefined}>All fleets</a>
          </Button>
          <Button asChild variant="ghost" className={cn('triggers-link h-9 px-3', page === 'triggers' ? 'bg-muted text-foreground' : 'text-muted-foreground')} title={troubled.map(({ name, text }) => `${name}: ${text}`).join('\n') || 'What starts by itself: on a schedule, or when an email arrives'}>
            <a href="#/triggers" aria-current={page === 'triggers' ? 'page' : undefined}>
              Triggers
              {/* A job that couldn't start has no chat to list under "Needs you". */}
              {troubled.length > 0 && <Badge className="failed-jobs border-transparent bg-destructive text-white">{troubled.length} failed</Badge>}
            </a>
          </Button>
        </nav>
        {board === 'dev' && <Badge className="border-transparent bg-warning text-white uppercase">dev</Badge>}
        {/* A page can show what it's about here (focus mode: the fleet it shows). */}
        <div id="topbar-slot" className={cn('flex min-w-0 flex-1 items-center gap-2', focus && 'max-lg:order-last max-lg:basis-full')} />
        {running.length > 0 && (
          <span className="busy inline-flex items-center gap-2 text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {running.at(-1).label}{running.length > 1 ? ` and ${running.length - 1} more` : ''}…
          </span>
        )}
        {failed && (
          <span className="busy-failed inline-flex max-w-[50ch] items-center gap-1.5 text-destructive" role="alert">
            {failed.label} failed: {failed.message}
            <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={dismissFailure}><X /></Button>
          </span>
        )}
        {focus ? (
          // Focus mode is already going through what needs the user.
          <Button asChild variant="outline" className="in-focus h-9 rounded-full border-info/50 text-info hover:text-info" title="Leave focus mode">
            <a href="#/"><Crosshair />In focus mode<X /></a>
          </Button>
        ) : (
          <Button
            variant={needs ? 'outline' : 'ghost'}
            className={cn('needs-count h-9 rounded-full', needs ? 'border-warning/50 text-warning hover:text-warning' : 'none text-muted-foreground')}
            aria-expanded={panel === 'needs'}
            onClick={() => toggle('needs')}
            title="What's waiting on you"
          >
            {needs ? <BellDot /> : <Bell />}
            {needs ? `${needs} ${needs === 1 ? 'needs' : 'need'} you` : 'Nothing needs you'}
            <ChevronDown className={cn('transition-transform', panel === 'needs' && 'rotate-180')} />
          </Button>
        )}
        {update && (
          <Button variant="outline" size="sm" className="update rounded-full text-info" onClick={() => location.reload()} title="A new version of the board is running. It reloads by itself when you switch away from this tab.">
            Board updated · Reload
          </Button>
        )}
        <span className="live inline-flex items-center gap-1.5 pl-1 text-muted-foreground">
          <span className={cn('size-2 rounded-full', live ? 'bg-success' : 'bg-destructive')} />
          {live ? 'Live' : loaded ? 'Reconnecting…' : 'Connecting…'}
        </span>
      </div>
      {panel === 'needs' && !focus && (
        // A link in it goes somewhere else on the board (a fleet's row or
        // page, a file): the dropdown gets out of the way.
        <div className="ask-panel absolute top-[calc(100%+6px)] grid gap-3 overflow-auto rounded-xl border bg-popover p-4 text-popover-foreground shadow-xl needs-panel" role="dialog" aria-label="Needs you" onClick={(e) => e.target.closest('a') && setPanel(null)}>
          {needsPanel}
        </div>
      )}
      {startingNew && settings && (
        <div className="ask-panel absolute top-[calc(100%+6px)] grid gap-3 overflow-auto rounded-xl border bg-popover p-4 text-popover-foreground shadow-xl max-h-[min(86vh,860px)]" role="dialog" aria-label="New fleet">
          <NewTask key={panel} fleets={fleets} kinds={settings.kinds} starters={settings.starters.scheduled} onSchedule={panel === 'new-job'} onEmailTrigger={onEmailTrigger} onClose={() => setPanel(null)} />
        </div>
      )}
      {panel === 'ask' && (
        <div className="ask-panel ask-me absolute top-[calc(100%+6px)] gap-3 rounded-xl border bg-popover p-4 text-popover-foreground shadow-xl" role="dialog" aria-label="Ask the Robot Overlord">
          {me && (
            <div className="ask-latest">
              <div className="ask-state"><StatePills agent={me} now={now} /></div>
              <LatestMessage key={`${me.address}:${me.turn}`} text={me.reply?.text ?? me.latest} from={me.address} whole />
            </div>
          )}
          <MessageBox
            agent={me}
            sent={sent.filter((m) => !m.to || m.to === me?.address)}
            placeholder="Ask the Robot Overlord anything. ⌘ Enter sends."
            now={now}
            onSending={(_text, id) => onReplying(me, id)}
            autoFocus
          />
        </div>
      )}
    </div>
  );
}
