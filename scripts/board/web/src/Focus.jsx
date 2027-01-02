import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Loader2, MoonStar, Paperclip, Pencil, Pin, Siren, ThumbsDown, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { LatestMessage } from './LatestMessage.jsx';
import { MessageBox } from './MessageBox.jsx';
import { Screen } from './FleetView.jsx';
import { PromptAnswer } from './PromptAnswer.jsx';
import { Conversation } from './Conversation.jsx';
import { LABEL, TONE } from './NeedsYou.jsx';
import { fleetName } from './FleetTable.jsx';
import { atDeadline } from './deliveries.js';
import { ANSWER_WAIT_MS, awaitingAnswer, focusFrame, START, waitEnds } from './focus.js';
import { canGotIt, canMarkUnneeded, withoutQuestion } from './question.js';
import { GotIt } from './Question.jsx';
import { GOT_IT_GUARD_MS } from './answered.js';
import { CloseFleetButton } from './CloseDialog.jsx';
import { FileList, linkedCount } from './FileView.jsx';
import { RenameForm } from './Rename.jsx';
import { UrgentToggle } from './Urgent.jsx';
import { agoText, canRename, isAgent, kindOf } from './format.js';
import { waitForPause } from './hold.js';
import { useNow } from './useBoard.js';

const exit = () => {
  location.hash = '#/';
};

// An entry that came up by itself (an urgent one that took over, or the next
// one once the wait for an answer is over) takes no clicks or typing, and shows
// faded, until the user has stopped typing, clicking and moving the pointer
// this long: what they were still doing was meant for another agent.
const PAUSE_MS = 800;
// The entry's fleet's files, under its card, as on the fleet's page.
const FILES = 'focus-files';
// The agent the user stays with, kept for this tab so a reload keeps it.
const STAY = 'focus-stay';

function useStay() {
  const [stay, setStay] = useState(() => sessionStorage.getItem(STAY));
  const set = (address) => {
    if (address) sessionStorage.setItem(STAY, address);
    else sessionStorage.removeItem(STAY);
    setStay(address);
  };
  return [stay, set];
}

// The entries the user skipped, kept for this tab, so a reload (the board
// reloads itself for a new version) doesn't bring them back ahead of the rest.
// Leaving focus mode forgets them: it starts from the top the next time.
const SKIPS = 'focus-skips';

function loadSkips() {
  try {
    return JSON.parse(sessionStorage.getItem(SKIPS));
  } catch {
    return null;
  }
}

// Focus mode: "Needs you" one entry at
// a time. If Got it leaves a fleet with nothing running, that card stays
// open so the user can message, snooze, close, or skip it.
// After a message sent here it first waits up to 30 seconds for the answer: if
// something from that agent comes on "Needs you" by then, it stays with it.
// Reordering the fleets, on any page or in Herdr, moves it at once to an
// entry raised above the one it shows.
// "Stay" pins the entry's agent: focus keeps showing it after a reply or
// "Got it", for a back-and-forth, until the user unpins it, skips, or its
// fleet snoozes or closes.
// A fleet marked urgent takes over from any of these as soon as its agent is
// ready for the user, and then focus goes back to where they were.
export function FocusView({ handledFleet, round, showMenu, fleets, loaded, now, onGotIt, onReplying, onCloseFleet, onSnooze, onUrgent }) {
  // Where the user is (`current`), the entry on the page (`shown`, the same
  // unless an urgent one took over), and the ones they skipped (focus.js).
  const [place, setPlace] = useState(START);
  const [stay, setStay] = useStay();
  const [writingAt, setWritingAt] = useState(null);
  const open = useRef([]);
  const finishing = useRef(new Map());
  const allSkipped = useRef(false);
  // The agent the user just sent a message, while focus waits for its answer:
  // { address, until }, and `over` once the time is up, for the one
  // render that brings up the next entry.
  const [wait, setWait] = useState(null);
  const awaited = wait ? awaitingAnswer(round, fleets, wait.address) : null;
  const waits = Boolean(awaited);
  const ends = waits && !wait.over ? waitEnds({ ...wait, writing: writingAt === wait.address }, awaited) : null;
  useEffect(() => {
    if (wait && (!waits || wait.over)) setWait(null);
  }, [wait, waits]);
  useEffect(() => {
    if (ends == null) return undefined;
    return atDeadline(ends, () => setWait((w) => w && { ...w, over: true }));
  }, [ends]);
  const seenOrder = useRef(null);
  const loadedSkips = useRef(false);
  const handled = useRef(handledFleet);
  const sentHandled = useRef(null);
  const recovery = useRef(null);
  const activeWriter = useRef(null);
  const [delivered, setDelivered] = useState(null);
  const sentFinished = delivered && delivered !== sentHandled.current &&
    (wait?.request !== delivered.request || wait.over || !awaited);
  const actions = [];
  if (handledFleet && handledFleet !== handled.current) actions.push({ ...handledFleet, afterCard: true });
  if (sentFinished) actions.push({ id: delivered.id, afterCard: stay != null });
  const frame = focusFrame({
    place, round, fleets, stay, wait, writingAt, open: open.current, finishing: finishing.current,
    handled: actions, seenOrder: seenOrder.current, savedSkips: loaded && !loadedSkips.current ? loadSkips() : undefined,
    allSkipped: allSkipped.current, recovering: recovery.current,
  });
  const { pinned, need, interrupted, cameUp, next, waitsHere, idleInFleet, afterMovingOn } = frame;
  const address = need?.agent.address ?? null;
  // Not on reload, which runs no cleanup, nor during StrictMode setup.
  useEffect(() => () => {
    if (location.hash !== '#/focus') {
      sessionStorage.removeItem(SKIPS);
      sessionStorage.removeItem(STAY);
    }
  }, []);
  useEffect(() => {
    if (loaded && stay && !pinned) setStay(null);
  }, [loaded, stay, pinned]);
  useLayoutEffect(() => {
    if (loaded) {
      loadedSkips.current = true;
      sessionStorage.setItem(SKIPS, JSON.stringify({ version: 1, skipped: frame.place.skipped, skippedUrgent: frame.place.skippedUrgent }));
    }
    seenOrder.current = frame.order;
    finishing.current = frame.finishing;
    if (frame.place.current !== place.current || frame.place.shown !== place.shown ||
      frame.place.tookOver !== place.tookOver || frame.place.skipped !== place.skipped ||
      frame.place.skippedUrgent !== place.skippedUrgent) setPlace(frame.place);
    open.current = frame.here;
    allSkipped.current = loaded && !need && round.length > 0;
    handled.current = handledFleet;
    if (sentFinished) sentHandled.current = delivered;
    recovery.current = null;
  });
  const skip = () => {
    if (waitsHere) setWait(null);
    if (!interrupted) setStay(null);
    setPlace(afterMovingOn);
  };
  const others = round.filter((entry) => entry.agent.address !== address && entry !== idleInFleet);
  const staying = Boolean(pinned) && stay === address;
  const onStay = () => {
    setStay(staying ? null : address);
    if (waitsHere) setWait(null);
  };
  // A message sent to the agent the user stays with needs no wait.
  const onSent = (request) => !staying && setWait({ address, request, until: Date.now() + ANSWER_WAIT_MS });
  const recover = (agent) => {
    const editor = document.activeElement;
    const otherEditor = editor?.matches('textarea, input, [contenteditable="true"]') &&
      ((open.current[0]?.agent.address !== agent.address && editor.value?.trim()) || !editor.closest('main.focus'));
    if ((activeWriter.current && activeWriter.current !== agent.address) || otherEditor) return;
    recovery.current = agent.address;
    setPlace((current) => ({ ...current, current: agent.address, shown: agent.address, tookOver: false }));
  };
  const replyFailed = (agent, request) => {
    setWait((waiting) => waiting?.request === request ? null : waiting);
    recover(agent);
  };
  const onWriting = useCallback((writing) => {
    activeWriter.current = writing ? address : null;
    setWritingAt(activeWriter.current);
  }, [address]);
  const lastAcknowledgment = useRef(null);
  const acknowledge = async (event, agent, key, mark) => {
    if (event.detail) lastAcknowledgment.current = { at: Date.now(), x: event.clientX, y: event.clientY };
    if (await onGotIt(agent, key, mark) === false) recover(agent);
  };
  const guardAcknowledgment = (event) => {
    const last = lastAcknowledgment.current;
    if (event.detail && last && Date.now() - last.at < GOT_IT_GUARD_MS &&
      Math.abs(event.clientX - last.x) <= 8 && Math.abs(event.clientY - last.y) <= 8) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const idle = round.filter((n) => n.why === 'idle').length;
  const needs = round.length;
  const waiting = others.length;
  return (
    <main className="focus mx-auto grid max-w-4xl gap-4" onClickCapture={guardAcknowledgment}>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Focus</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {`${needs} ${needs === 1 ? 'needs' : 'need'} you`}
            {idle > 0 && ` · ${idle} with nothing running`}
            {staying ? ` · staying with ${address}${waiting ? `, ${waiting} waiting` : ''}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {showMenu}
          <Button variant="outline" onClick={exit}><X />Exit focus</Button>
        </div>
      </header>
      {!loaded ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : need ? (
        <>
          <FocusCard key={address} need={need} now={now} onGotIt={acknowledge} onReplying={onReplying} onSent={onSent} onSendCompleted={setDelivered} onSendFailed={replyFailed} onWriting={onWriting} ends={ends} cameUp={cameUp} onSkip={skip} staying={staying} onStay={onStay} onCloseFleet={onCloseFleet} onSnooze={onSnooze} next={next} goesBack={next && next.agent.address === interrupted.agent.address} onUrgent={onUrgent} />
          <FileList fleet={need.fleet} now={now} id={FILES} />
        </>
      ) : (
        <Card className="items-center gap-3 px-6 py-10 text-center">
          <p className="text-lg font-semibold">{round.length ? "That's all of them" : 'All clear'}</p>
          <p className="text-sm text-muted-foreground">{round.length ? `${round.length} ${round.length === 1 ? 'card' : 'cards'} left` : 'No fleets need you right now.'}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {round.length > 0 && <Button onClick={() => { allSkipped.current = false; setPlace(START); }}>Go round again</Button>}
            <Button variant={round.length ? 'outline' : 'default'} onClick={exit}>Back to fleets</Button>
          </div>
        </Card>
      )}
    </main>
  );
}

// What an urgent entry says when it took over from the one the user was on.
// Once its mark is taken off, it says only where focus goes next.
// Back to it now waits, like the card, while the entry is held.
function TookOver({ need, next, goesBack, onBack, held }) {
  // Once the user has written to it, focus only waits here for its answer.
  const sent = need.why === 'sent';
  const urgent = need.fleet.urgent && !sent && need.why !== 'idle';
  return (
    <div className={cn('took-over flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-2.5 text-sm', urgent ? 'border-destructive/40 bg-destructive/10' : 'text-muted-foreground')} role="status">
      {urgent && <Siren className="size-4 shrink-0 text-destructive" aria-hidden="true" />}
      <p className="min-w-0 flex-1">
        {urgent && <><span className="font-semibold">{fleetName(need.fleet)} is urgent and needs you.</span>{' '}</>}
        Next, focus goes {goesBack ? 'back to' : 'to'} {fleetName(next.fleet)}, with anything you were typing there.
      </p>
      <Button size="sm" variant="outline" title={sent ? 'Go back without waiting for its answer' : `Skip this for now.${urgent ? ' It comes back once you finish another, or when it has something new.' : ''}`} disabled={held} onClick={onBack}><ArrowLeft />Back to it now</Button>
    </div>
  );
}

// How long focus still waits for the answer to a message just sent, until
// `ends` (waitEnds in focus.js), or what keeps it here past that.
function WaitNote({ ends, writing }) {
  const now = useNow(500);
  const seconds = Math.min(ANSWER_WAIT_MS / 1000, Math.max(0, Math.ceil((ends - now) / 1000)));
  const note = writing ? "Stays here while you're writing" : ends == null ? 'Reading its answer…' : `Next in ${seconds}s unless it needs you`;
  return <span className="wait-note text-xs text-muted-foreground tabular-nums">{note}</span>;
}

// `cameUp`: it took another entry's place by itself, not because of something
// the user just did.
function FocusCard({ need, now, onGotIt, onReplying, onSent, onSendCompleted, onSendFailed, onWriting, ends, cameUp, onSkip, staying, onStay, onCloseFleet, onSnooze, next, goesBack, onUrgent }) {
  const { fleet, agent, why, text, question, key, worker } = need;
  const before = question ? withoutQuestion(text) : text;
  // A prompt an agent is blocked on is answered with its choices, not a message.
  const canReply = isAgent(agent) && why !== 'blocked';
  const stuck = why === 'blocked' || why === 'error';
  // While focus waits for an answer, Got it and Didn't need me show but can't be
  // pressed, so Move on now stays where it is when the answer arrives.
  const waits = why === 'sent';
  const idle = why === 'idle';
  const gotIt = canGotIt(why) || waits;
  // "Didn't need me": Got it, and the board keeps the reply for tuning focus mode.
  const canMark = canMarkUnneeded(why) || waits;
  const when = why === 'question' || why === 'answer' || why === 'woken' ? need.at ?? agent.reply?.at ?? agent.since_ms : agent.since_ms;
  const to = fleet.overlord ? undefined : agent.address;
  // Closing it here works as on its row or its page.
  const canClose = Boolean(onCloseFleet && fleet.id && !fleet.overlord);
  const files = linkedCount(fleet);
  const close = canClose && (
    <CloseFleetButton fleet={fleet} onCloseFleet={onCloseFleet} label={idle ? 'Close' : null} className="rounded-full" />
  );
  const snooze = onSnooze && canRename(fleet) && (
    <Button size={idle ? 'sm' : 'icon-sm'} variant="outline" className="rounded-full" aria-label="Snooze" title="Snooze this fleet" onClick={() => onSnooze(fleet)}>
      <MoonStar />{idle && 'Snooze'}
    </Button>
  );
  // Stay: a pin. Pinning pushes it in: the pin drives down into the button, which stays
  // pressed in (sunk, shadowed inside) while pinned (`.stay-pushed`, index.css).
  const pin = onStay && (
    <Button
      size="icon-sm"
      variant="outline"
      className={cn('stay rounded-full', staying && 'stay-pushed')}
      aria-label={staying ? 'Unpin' : 'Stay here'}
      aria-pressed={staying}
      title={staying ? `Staying with ${agent.address}. Unpin to move on to the next that needs you once you reply or press Got it.` : `Stay with ${agent.address}: focus keeps it here after you reply or press Got it, until you unpin it.`}
      onClick={onStay}
    >
      <Pin className={staying ? 'fill-current' : ''} />
    </Button>
  );
  // One that came up by itself waits for a pause in the user's typing, clicks and
  // pointer moves: the card, its heading in the top bar and Back to it now
  // take no input and show faded (`.hold`, index.css) until then. The cursor
  // then goes in its reply box, unless they're writing elsewhere, as in the
  // top bar's message to the overlord.
  const [held, setHeld] = useState(cameUp);
  const [cursor, setCursor] = useState(!cameUp);
  useEffect(() => {
    if (!held) return undefined;
    return waitForPause(window, PAUSE_MS, () => {
      setHeld(false);
      setCursor(!document.activeElement?.matches('input, textarea, select'));
    });
  }, [held]);
  // Renaming its fleet, in the top bar, as on its row or its page.
  const [renaming, setRenaming] = useState(false);
  const doneRenaming = useCallback(() => setRenaming(false), []);
  // Focus doesn't move on from under a message or a name the user is writing.
  const [composing, setComposing] = useState(false);
  const writing = composing || renaming;
  useLayoutEffect(() => onWriting(writing), [writing, onWriting]);
  // Which fleet this is, in the top bar beside its buttons, so it stays in view.
  const heading = renaming ? (
    <div className="focus-head flex min-w-0 flex-1 items-center gap-2 border-l pl-3">
      <span className="shrink-0 text-muted-foreground">#{fleet.priority}</span>
      <RenameForm fleet={fleet} onDone={doneRenaming} className="min-w-0 flex-1" />
    </div>
  ) : (
    <div className="focus-head hold flex min-w-0 flex-1 items-center gap-2 border-l pl-3" inert={held}>
      <Badge className={cn('shrink-0 border-transparent inline-flex', TONE[why])}>{LABEL[why]}</Badge>
      {staying && why !== 'stay' && <Pin className="size-4 shrink-0 rotate-45 fill-current text-primary" aria-label="Staying with this agent" />}
      {agent.state === 'working' && (
        <Badge variant="outline" className="shrink-0 gap-1 font-normal text-muted-foreground" title={why === 'editing' ? 'This agent is working while you edit.' : why === 'stay' || waits ? "It's working on what you sent." : "It's busy with something; this is still waiting on you."}>
          <Loader2 className="animate-spin text-success" aria-hidden="true" />working
        </Badge>
      )}
      <a className="min-w-0 truncate font-semibold underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-current" href={`#/fleet/${fleet.id}`} title={`Open ${fleetName(fleet)}`}>
        {fleet.overlord ? '' : <span className="font-normal text-muted-foreground">#{fleet.priority} </span>}{fleetName(fleet)}
      </a>
      {canRename(fleet) && (
        <Button variant="ghost" size="icon-xs" className="shrink-0 text-muted-foreground/60 hover:text-foreground" aria-label={`Rename ${fleetName(fleet)}`} title="Rename this fleet" onClick={() => setRenaming(true)}>
          <Pencil />
        </Button>
      )}
      <UrgentToggle fleet={fleet} onUrgent={onUrgent} compact />
      <span className={cn('shrink-0 text-xs text-muted-foreground', fleet.agents.length > 1 ? 'inline' : 'hidden xl:inline')}>
        <span className="font-mono">{agent.address}</span>
        <span className="hidden xl:inline"> {kindOf(agent)}{when ? ` · ${agoText(when, now)}` : ''}</span>
      </span>
    </div>
  );
  // How to go on from this entry, in one row under the reply box, which adds
  // Send at its end.
  const row = Boolean(gotIt || onSkip || onStay || canClose || snooze || files > 0) && (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      {gotIt && <GotIt onGotIt={(event) => onGotIt(event, agent, key)} size="icon-sm" disabled={waits} />}
      {canMark && (
        <Button variant="outline" size="icon-sm" className="not-needed rounded-full" aria-label="Didn't need me" title="Didn't need me: takes it off the list like Got it, and saves this reply so focus mode can learn what to leave out" disabled={waits} onClick={(event) => onGotIt(event, agent, key, { why, text, at: when, turn: agent.turn })}>
          <ThumbsDown />
        </Button>
      )}
      {onSkip && <Button variant="outline" size="icon-sm" className="skip rounded-full" aria-label={waits ? 'Move on now' : 'Skip for now'} title={waits ? 'Move on now, without waiting for its answer' : 'Skip this card for this round'} onClick={onSkip}><ArrowRight /></Button>}
      {pin}
      {snooze}
      {close}
      {waits && <WaitNote ends={ends} writing={writing} />}
      {files > 0 && (
        <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" title="Files its fleet's agents linked, below" onClick={() => document.getElementById(FILES)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          <Paperclip />{files} {files === 1 ? 'file' : 'files'}
        </Button>
      )}
    </div>
  );
  const [slot, setSlot] = useState(null);
  useLayoutEffect(() => setSlot(document.getElementById('topbar-slot')), []);
  // A reply deals with the entry at once, and the card stays while focus waits
  // for the answer, or for as long as the user stays with the agent. The reply
  // shows at the end of the conversation until the conversation has it.
  const [sentNow, setSentNow] = useState([]);
  const sending = (text, id) => {
    setSentNow((old) => [...old, { id, who: 'you', text, at: Date.now() }]);
    // The box is empty now; it says so itself only after this shows.
    setComposing(false);
    const request = onReplying(agent, id, key);
    onSent(request);
    return {
      async delivered() {
        await request.delivered();
        onSendCompleted({ id: fleet.id, request });
      },
      failed() {
        request.failed();
        setSentNow((old) => old.filter((line) => line.id !== id));
        onSendFailed(agent, request);
      },
    };
  };
  // Each entry starts at the top of the page; its conversation, once
  // loaded, moves to where what's new begins.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);
  return (
    <>
    {next && <TookOver need={need} next={next} goesBack={goesBack} onBack={onSkip} held={held} />}
    <Card className={cn('need hold gap-4 px-6 py-5', `is-${why}`)} inert={held}>
      {slot && createPortal(heading, slot)}
      <Conversation
        agent={agent}
        question={question}
        now={now}
        sentNow={sentNow}
        fallback={!stuck && (
          <>
            {before && <div className="latest text-sm"><LatestMessage key={key} text={before} whole from={agent.address} /></div>}
            {question && (
              <div className="latest rounded-md border-l-4 border-warning bg-warning/10 px-3 py-2 text-sm font-medium">
                <LatestMessage key={`${key}?`} text={question} whole from={agent.address} />
              </div>
            )}
          </>
        )}
      />
      {worker && (
        <p className="worker-note text-sm text-muted-foreground">
          <span className="font-mono">{agent.address}</span> {agent.name ?? kindOf(agent)}, a worker in this fleet, is waiting on you.
        </p>
      )}
      {need.stalled && <p className="text-sm text-muted-foreground">Your message hasn’t started the agent yet.</p>}
      {why === 'blocked' && agent.prompt && (
        <>
          <PromptAnswer key={agent.prompt.signature} agent={agent} />
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Its screen</summary>
            <Screen agent={agent} />
          </details>
        </>
      )}
      {stuck && !(why === 'blocked' && agent.prompt) && (
        <>
          <Screen agent={agent} />
          <p className="text-sm text-muted-foreground">
            {why === 'blocked' ? 'Answer it in its tab in Herdr. This moves on once it stops waiting.' : 'It stopped with an error. This moves on once it runs again or ends.'}
          </p>
        </>
      )}
      {(canReply || row) && (
      <div className="sticky bottom-0 -mx-6 -mb-5 grid gap-3 rounded-b-xl border-t bg-card/95 px-6 pt-3 pb-4 backdrop-blur-md">
      {canReply && (
        <MessageBox
          address={to}
          agent={agent}
          ariaLabel={fleet.overlord ? 'Reply to the Robot Overlord' : `Reply to ${agent.address}`}
          placeholder={idle
            ? need.waitsFor ? `Waiting for “${need.waitsFor}”, which is still going. What's next?` : "What's next?"
            : fleet.overlord ? 'Reply to the Robot Overlord. ⌘ Enter sends.' : `Reply to ${agent.address}, as if typed in its tab. ⌘ Enter sends.`}
          autoFocus={cursor}
          keepScroll
          footer={row}
          onWriting={setComposing}
          onSending={sending}
        />
      )}
      {!canReply && row}
      </div>
      )}
    </Card>
    </>
  );
}
