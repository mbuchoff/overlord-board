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
import { afterDealt, afterReorder, afterShowing, afterSkip, ANSWER_WAIT_MS, awaitingAnswer, canGotIt, canMarkUnneeded, focusCompletion, focusEntry, followIdle, idleAfterAnswer, reopened, START, stayingWith, waitEnds, waitingKey, withoutQuestion } from './question.js';
import { GotIt } from './Question.jsx';
import { GOT_IT_GUARD_MS } from './answered.js';
import { CloseFleetButton } from './CloseDialog.jsx';
import { FileList, linkedCount } from './FileView.jsx';
import { RenameForm } from './Rename.jsx';
import { UrgentToggle } from './Urgent.jsx';
import { agoText, canRename, isAgent, kindOf } from './format.js';
import { waitForPause } from './hold.js';
import { useNow } from './useBoard.js';
import { spinnerOf } from './working.js';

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
// reloads itself for a new version) or a visit to another page doesn't bring
// them back ahead of the rest.
const SKIPS = 'focus-skips';

function loadSkips() {
  try {
    return JSON.parse(sessionStorage.getItem(SKIPS));
  } catch {
    return null;
  }
}

// Focus mode: "Needs you" and then fleets with nothing running, one entry at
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
export function FocusView({ round, showMenu, fleets, loaded, sent, now, onGotIt, onReplying, onReplyFailed, onCloseFleet, onSnooze, onUrgent }) {
  // Where the user is (`current`), the entry on the page (`shown`, the same
  // unless an urgent one took over), and the ones they skipped (question.js).
  const [place, setPlace] = useState(START);
  const [done, setDone] = useState(() => new Set());
  const [stay, setStay] = useStay();
  const [writingAt, setWritingAt] = useState(null);
  const open = useRef([]);
  const finishing = useRef(new Map());
  // The agent the user just sent a message, while focus waits for its answer:
  // { address, until, replyAt }, and `over` once the time is up, for the one
  // render that brings up the next entry.
  const [wait, setWait] = useState(null);
  const pending = wait && !wait.over ? awaitingAnswer(round, fleets, wait.address) : null;
  const idleAnswer = idleAfterAnswer(round, pending, wait?.replyAt);
  const awaited = idleAnswer ? null : pending;
  const waits = Boolean(awaited);
  const ends = waits ? waitEnds({ ...wait, writing: writingAt === wait.address }, awaited) : null;
  useEffect(() => {
    if (wait && !waits) setWait(null);
  }, [wait, waits]);
  useEffect(() => {
    if (ends == null) return undefined;
    const timer = setTimeout(() => setWait((w) => w && { ...w, over: true }), ends - Date.now());
    return () => clearTimeout(timer);
  }, [ends]);
  const order = fleets.map((f) => f.id);
  const [seenOrder, setSeenOrder] = useState(order);
  // Set while rendering, so the entry it moves away from doesn't flash.
  if (order.join(' ') !== seenOrder.join(' ')) {
    setSeenOrder(order);
    setPlace(afterReorder(place, round, fleets, seenOrder, awaited));
  }
  // The skips it had are back once "Needs you" is loaded, before anything
  // shows, so a skipped entry doesn't flash. After the reorder above, which
  // the fleets' first arrival looks like.
  const [ready, setReady] = useState(false);
  if (loaded && !ready) {
    setReady(true);
    setPlace(reopened(loadSkips(), round));
  }
  const { skipped, skippedUrgent } = place;
  useEffect(() => {
    if (ready) sessionStorage.setItem(SKIPS, JSON.stringify({ skipped, skippedUrgent }));
  }, [ready, skipped, skippedUrgent]);
  const pinned = stayingWith(round, fleets, stay);
  const previous = open.current[0];
  const previousAddress = previous?.agent.address;
  // If an idle fleet starts work, keep its editor mounted while it has a
  // draft. Once the draft is cleared, the next card comes up held.
  const formerIdle = previous?.why === 'idle' || previous?.why === 'editing';
  const goneIdle = formerIdle && !round.some((n) => n.agent.address === previousAddress)
    ? stayingWith([], fleets, previousAddress)
    : null;
  const draft = goneIdle && writingAt === previousAddress && (place.tookOver ? place.shown : place.current) === previousAddress
    ? { ...goneIdle, why: 'editing' }
    : null;
  const held = awaited ?? draft;
  const nextPlace = followIdle(place, open.current, round, pinned, held);
  const { need, interrupted } = focusEntry(round, nextPlace, pinned, held);
  const address = need?.agent.address ?? null;
  const cameUp = Boolean(interrupted || wait?.over ||
    (goneIdle && address !== previousAddress && spinnerOf(goneIdle.fleet, undefined, fleets)));
  // Snoozing or closing the fleet ends Stay.
  useEffect(() => {
    if (loaded && stay && !pinned) setStay(null);
  }, [loaded, stay, pinned]);
  // The count updates when an entry is dealt with. Skipped urgent entries wait
  // until that card leaves the page, even if it has changed to an idle card.
  useLayoutEffect(() => {
    const here = [need, interrupted].filter(Boolean);
    const completion = focusCompletion(open.current, round, here, finishing.current);
    finishing.current = completion.finishing;
    const { completed, left } = completion;
    const newlyDone = completed.map(waitingKey).filter((key) => !done.has(key));
    if (newlyDone.length) setDone(new Set([...done, ...newlyDone]));
    // Set only when it changes: React keeps an update that changes nothing and
    // runs it again later, which would undo a place set while rendering, such
    // as the skips brought back above.
    const next = left.length
      ? afterDealt(nextPlace, left, round, pinned, held)
      : afterShowing(nextPlace, need, interrupted);
    if (next.current !== place.current || next.shown !== place.shown || next.tookOver !== place.tookOver ||
      next.skipped !== place.skipped || next.skippedUrgent !== place.skippedUrgent) setPlace(next);
    open.current = here;
  });
  const waitsHere = need?.why === 'sent';
  const idleInFleet = need && round.find((n) => n.why === 'idle' && n.fleet.id === need.fleet.id);
  const skip = () => {
    // The user already dealt with this one: only the wait ends.
    if (waitsHere) {
      setWait(null);
      if (idleInFleet) setPlace(afterSkip(place, idleInFleet, interrupted));
      return;
    }
    if (!interrupted) setStay(null);
    setPlace(afterSkip(place, (need.why === 'idle' && idleInFleet) || need, interrupted));
  };
  // Skip for now is offered while there's another entry to go to, and Move on
  // now during any wait.
  const others = round.filter((n) => n.agent.address !== address && !(need?.why === 'idle' && n === idleInFleet));
  const canSkip = waitsHere || Boolean(interrupted) || others.length > 0;
  const staying = Boolean(pinned) && stay === address;
  const onStay = () => {
    setStay(staying ? null : address);
    if (waitsHere) setWait(null);
  };
  // A message sent to the agent the user stays with needs no wait.
  const onSent = () => !staying && setWait({ address, until: Date.now() + ANSWER_WAIT_MS, replyAt: need.agent.reply?.at });
  const replyFailed = (agent, key) => {
    setWait((waiting) => waiting?.address === agent.address ? null : waiting);
    onReplyFailed(agent, key);
  };
  const onWriting = useCallback((writing) => setWritingAt((old) => writing ? address : old === address ? null : old), [address]);
  // Got it can change the controls under the pointer before the second click.
  const lastAcknowledgment = useRef(null);
  const acknowledge = (event, ...args) => {
    if (event.detail) lastAcknowledgment.current = { at: Date.now(), x: event.clientX, y: event.clientY };
    onGotIt(...args);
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
  const needs = round.length - idle;
  const waiting = others.length;
  return (
    <main className="focus mx-auto grid max-w-4xl gap-4" onClickCapture={guardAcknowledgment}>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Focus</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {`${needs} ${needs === 1 ? 'needs' : 'need'} you`}
            {idle > 0 && ` · ${idle} with nothing running`}
            {done.size > 0 && ` · ${done.size} dealt with`}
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
          <FocusCard key={address} need={need} sent={sent} now={now} onGotIt={acknowledge} onReplying={onReplying} onReplyFailed={replyFailed} onSent={onSent} onWriting={onWriting} ends={ends} cameUp={cameUp} onSkip={canSkip ? skip : null} staying={staying} onStay={onStay} onCloseFleet={onCloseFleet} onSnooze={onSnooze} interrupted={interrupted} onUrgent={onUrgent} />
          <FileList fleet={need.fleet} now={now} id={FILES} />
        </>
      ) : (
        <Card className="items-center gap-3 px-6 py-10 text-center">
          <p className="text-lg font-semibold">All clear</p>
          <p className="text-sm text-muted-foreground">No fleets need you right now, and there are no idle fleets to check.</p>
          <Button onClick={exit}>Back to fleets</Button>
        </Card>
      )}
    </main>
  );
}

// What an urgent entry says when it took over from the one the user was on.
// Once its mark is taken off, it says only where focus goes next.
// Back to it now waits, like the card, while the entry is held.
function TookOver({ need, interrupted, onBack, held }) {
  // Once the user has written to it, focus only waits here for its answer.
  const sent = need.why === 'sent';
  const urgent = need.fleet.urgent && !sent && need.why !== 'idle';
  return (
    <div className={cn('took-over flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-2.5 text-sm', urgent ? 'border-destructive/40 bg-destructive/10' : 'text-muted-foreground')} role="status">
      {urgent && <Siren className="size-4 shrink-0 text-destructive" aria-hidden="true" />}
      <p className="min-w-0 flex-1">
        {urgent && <><span className="font-semibold">{fleetName(need.fleet)} is urgent and needs you.</span>{' '}</>}
        Next, focus goes back to {fleetName(interrupted.fleet)}, with anything you were typing there.
      </p>
      <Button size="sm" variant="outline" title={sent ? 'Go back without waiting for its answer' : `Skip this for now.${urgent ? ' It comes back once you finish another, or when it has something new.' : ''}`} disabled={held} onClick={onBack}><ArrowLeft />Back to it now</Button>
    </div>
  );
}

// How long focus still waits for the answer to a message just sent, until
// `ends` (waitEnds in question.js), or what keeps it here past that.
function WaitNote({ ends, writing }) {
  const now = useNow(500);
  const seconds = Math.min(ANSWER_WAIT_MS / 1000, Math.max(0, Math.ceil((ends - now) / 1000)));
  const note = writing ? "Stays here while you're writing" : ends == null ? 'Reading its answer…' : `Next in ${seconds}s unless it needs you`;
  return <span className="wait-note text-xs text-muted-foreground tabular-nums">{note}</span>;
}

// `cameUp`: it took another entry's place by itself, not because of something
// the user just did.
function FocusCard({ need, sent, now, onGotIt, onReplying, onReplyFailed, onSent, onWriting, ends, cameUp, onSkip, staying, onStay, onCloseFleet, onSnooze, interrupted, onUrgent }) {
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
  const when = why === 'question' || why === 'answer' ? need.at ?? agent.reply?.at ?? agent.since_ms : agent.since_ms;
  const to = fleet.overlord ? undefined : agent.address;
  // Closing it here works as on its row or its page.
  const canClose = Boolean(onCloseFleet && fleet.id && !fleet.overlord);
  const files = linkedCount(fleet);
  // Close: an X at the top of the reply box's buttons (in the bottom row when
  // there's no reply box).
  const close = canClose && (
    <CloseFleetButton fleet={fleet} onCloseFleet={onCloseFleet} label={idle ? 'Close' : null} className={cn('rounded-full', canReply && 'mb-auto')} />
  );
  const snooze = onSnooze && canRename(fleet) && (
    <Button size={idle ? 'sm' : 'icon-sm'} variant="outline" className="rounded-full" aria-label="Snooze" title="Snooze this fleet" onClick={() => onSnooze(fleet)}>
      <MoonStar />{idle && 'Snooze'}
    </Button>
  );
  // Stay: a pin, to the right of the reply box (beside Got it when there's none).
  // Pinning pushes it in: the pin drives down into the button, which stays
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
    <div className="focus-head hold flex min-w-0 items-center gap-2 border-l pl-3" inert={held}>
      <Badge className={cn('hidden shrink-0 border-transparent md:inline-flex', TONE[why])}>{LABEL[why]}</Badge>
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
      <span className="hidden shrink-0 text-xs text-muted-foreground xl:inline"><span className="font-mono">{agent.address}</span> {kindOf(agent)}{when ? ` · ${agoText(when, now)}` : ''}</span>
    </div>
  );
  const [slot, setSlot] = useState(null);
  useLayoutEffect(() => setSlot(document.getElementById('topbar-slot')), []);
  // A reply deals with the entry at once, and the card stays while focus waits
  // for the answer, or for as long as the user stays with the agent. The reply
  // shows at the end of the conversation until the conversation has it.
  const [sentNow, setSentNow] = useState([]);
  const sending = (text) => {
    setSentNow((old) => [...old, { who: 'you', text, at: Date.now() }]);
    // The box is empty now; it says so itself only after this shows.
    setComposing(false);
    onReplying(agent, key);
    onSent();
  };
  const failed = () => {
    setSentNow([]);
    onReplyFailed(agent, key);
  };
  // Each entry starts at the top of the page; its conversation, once
  // loaded, moves to where what's new begins.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);
  return (
    <>
    {interrupted && <TookOver need={need} interrupted={interrupted} onBack={onSkip} held={held} />}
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
      {idle && (
        <p className="text-sm text-muted-foreground">No agent in this fleet is working. What's next?</p>
      )}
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
      {(canReply || gotIt || onSkip || onStay || canClose || snooze || files > 0) && (
      <div className="sticky bottom-0 -mx-6 -mb-5 grid gap-3 rounded-b-xl border-t bg-card/95 px-6 pt-3 pb-4 backdrop-blur-md">
      {canReply && (
        <MessageBox
          address={to}
          agent={agent}
          sent={sent.filter((m) => (to ? m.to === to : !m.to || m.to === agent.address))}
          placeholder={fleet.overlord ? 'Reply to the Robot Overlord. ⌘ Enter sends.' : `Reply to ${agent.address}, as if typed in its tab. ⌘ Enter sends.`}
          now={now}
          autoFocus={cursor}
          keepScroll
          aside={<>{!idle && close}{!idle && snooze}{pin}</>}
          onWriting={setComposing}
          onSending={sending}
          onFailed={failed}
        />
      )}
      {(idle || gotIt || onSkip || (!canReply && (onStay || canClose || snooze)) || files > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {gotIt && <GotIt onGotIt={(event) => onGotIt(event, agent, key)} size="icon-sm" disabled={waits} />}
          {canMark && (
            <Button variant="outline" size="icon-sm" className="not-needed rounded-full" aria-label="Didn't need me" title="Didn't need me: takes it off the list like Got it, and saves this reply so focus mode can learn what to leave out" disabled={waits} onClick={(event) => onGotIt(event, agent, key, { why, text, at: when, turn: agent.turn })}>
              <ThumbsDown />
            </Button>
          )}
          {!canReply && pin}
          {onSkip && <Button variant="outline" size="icon-sm" className="skip rounded-full" aria-label={waits ? 'Move on now' : 'Skip for now'} title={waits ? 'Move on now, without waiting for its answer' : 'Skip for now: show it again after the rest'} onClick={onSkip}><ArrowRight /></Button>}
          {waits && <WaitNote ends={ends} writing={writing} />}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {files > 0 && (
              <Button variant="ghost" className="text-muted-foreground" title="Files its fleet's agents linked, below" onClick={() => document.getElementById(FILES)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                <Paperclip />{files} {files === 1 ? 'file' : 'files'}
              </Button>
            )}
            {(idle || !canReply) && snooze}
            {(idle || !canReply) && close}
          </div>
        </div>
      )}
      </div>
      )}
    </Card>
    </>
  );
}
