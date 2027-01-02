import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Crosshair } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { StateDot } from './StatePills.jsx';
import { canGotIt, firstLine, withoutQuestion } from './question.js';
import { GotIt } from './Question.jsx';
import { useSlide } from './slide.js';
import { flash } from './reveal.js';
import { LatestMessage } from './LatestMessage.jsx';
import { MessageBox } from './MessageBox.jsx';
import { agoText, isAgent, kindOf } from './format.js';
import { fleetName } from './FleetTable.jsx';
import { answerDraftKey, draftKey, drafts } from './drafts.js';
import { PromptAnswer } from './PromptAnswer.jsx';
import { UrgentMark } from './Urgent.jsx';
import { CloseFleetButton } from './CloseDialog.jsx';

// Scroll the table below to the fleet's row and mark it for a moment. A
// click with a modifier key, or on a fleet the filters hide, follows the
// link to the fleet's own page instead.
function showRow(event, fleet) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  const row = document.querySelector(`tbody.fleet-group[data-fleet="${CSS.escape(fleet.id)}"]`);
  if (!row) return;
  event.preventDefault();
  flash(row);
}

export const LABEL = { blocked: 'Blocked', error: 'Error', question: 'Question', answer: 'New answer', woken: 'Snooze ended', added: 'Added by you', stay: 'Staying', sent: 'Awaiting answer', idle: 'Nothing running', editing: 'Editing' };
// Red for stuck, amber for a question, blue for a new answer, as on the table;
// grey for a fleet the user put there.
export const TONE = { blocked: 'bg-destructive text-white', error: 'bg-destructive text-white', question: 'bg-warning text-white', answer: 'bg-info text-white', woken: 'bg-warning/15 text-amber-950 dark:text-amber-100', added: 'bg-muted-foreground text-background', stay: 'bg-primary text-primary-foreground', sent: 'bg-muted-foreground text-background', idle: 'bg-muted-foreground text-background', editing: 'bg-muted-foreground text-background' };

function Need({ need, unfolded, onUnfold, sent, now, onGotIt, onReplying, onSnooze, onCloseFleet }) {
  const { fleet, agent, why, key, worker } = need;
  // A prompt read off the screen shows as its question and choices, without
  // the rest of the screen.
  const prompt = why === 'blocked' ? agent.prompt : null;
  const text = prompt ? null : need.text;
  const question = prompt ? null : need.question;
  // A question reads like the end of a text thread: what led up to it, then
  // the question itself, always in full, just above the reply box.
  const before = question ? withoutQuestion(text) : text;
  // Folded, a prompt shows what it asks: a permission prompt its hook gave as
  // its tool and what that's for ("Bash command · Run the tests"), one read off
  // the screen as hc's summary ("approve Bash: …"), or the question under its
  // heading.
  const asked = prompt?.request != null && [...prompt.question.split('\n'), prompt.request.split('\n')[0]].slice(0, 2).join(' · ');
  const promptLine = prompt && (asked || agent.msg || prompt.question.split('\n').find((line) => !/^Ask ·/.test(line)) || prompt.question);
  // Open, it's like a conversation in a messaging app: the reply box is
  // always under the message, and opening it puts the cursor there.
  const [focus, setFocus] = useState(false);
  const open = () => {
    onUnfold(true);
    setFocus(true);
  };
  // A prompt an agent is blocked on is answered with its choices, not a message.
  const canReply = isAgent(agent) && why !== 'blocked';
  const when = why === 'question' || why === 'answer' || why === 'woken' ? need.at ?? agent.reply?.at ?? agent.since_ms : agent.since_ms;
  const to = fleet.overlord ? undefined : agent.address;
  return (
    <li className={cn('need grid min-w-0 gap-1.5 border-t py-3 first:border-t-0 first:pt-1', `is-${why}`, !unfolded && 'folded py-2')}>
      <div className="need-head flex flex-wrap items-center gap-x-2 gap-y-1">
        <Button variant="ghost" size="icon-xs" className="fold -ml-1 text-muted-foreground" aria-expanded={unfolded} title={unfolded ? 'Fold it' : 'Show all of it'} onClick={() => (unfolded ? onUnfold(false) : open())}>
          {unfolded ? <ChevronDown /> : <ChevronRight />}
        </Button>
        <Badge className={cn('border-transparent', TONE[why])}>{LABEL[why]}</Badge>
        <UrgentMark fleet={fleet} />
        {agent.state === 'working' && (
          <Badge variant="outline" className="gap-1 font-normal text-muted-foreground" title="It's busy with something else; this is still waiting on you.">
            <StateDot state="working" />working
          </Badge>
        )}
        <a className="need-fleet font-semibold hover:underline" href={`#/fleet/${fleet.id}`} title="Show its row below" onClick={(e) => showRow(e, fleet)}>
          {fleet.overlord ? '' : <span className="prio font-normal text-muted-foreground">#{fleet.priority} </span>}{fleetName(fleet)}
        </a>
        <span className="text-xs text-muted-foreground"><span className="font-mono">{agent.address}</span> {worker ? `${agent.name ?? kindOf(agent)}, a worker` : kindOf(agent)}{when ? ` · ${agoText(when, now)}` : ''}</span>
        <span className="need-actions ml-auto flex flex-wrap items-center gap-1">
          {canReply && (!unfolded || why === 'idle') && <Button size="xs" variant="outline" onClick={open}>Reply</Button>}
          {why === 'idle' && (
            <>
              <Button size="xs" variant="outline" onClick={() => onSnooze(fleet)}>Snooze</Button>
              <CloseFleetButton fleet={fleet} size="xs" label="Close" onCloseFleet={onCloseFleet} />
            </>
          )}
          {canGotIt(why) && <GotIt onGotIt={() => onGotIt(agent, key)} />}
          <Button asChild size="xs" variant="ghost"><a href={`#/fleet/${fleet.id}`}>Open</a></Button>
        </span>
      </div>
      {need.stalled && <p className="pl-7 text-sm text-muted-foreground">Your message hasn’t started the agent yet.</p>}
      {!unfolded && (text || promptLine) && (
        <button type="button" className="need-line block w-full min-w-0 truncate pl-7 text-left text-sm hover:text-info" title="Show all of it" onClick={open}>
          {promptLine || firstLine(question ?? text) || 'Show it'}
        </button>
      )}
      {unfolded && before && <div className="latest pl-7 text-sm"><LatestMessage key={key} text={before} from={agent.address} /></div>}
      {unfolded && question && (
        <div className="latest ml-7 rounded-md border-l-4 border-warning bg-warning/10 px-3 py-2 text-sm font-medium">
          <LatestMessage key={`${key}?`} text={question} whole from={agent.address} />
        </div>
      )}
      {unfolded && why === 'blocked' && (prompt
        ? <PromptAnswer key={prompt.signature} agent={agent} className="pl-7" />
        : <p className="pl-7 text-xs text-muted-foreground">Answer it in its tab in Herdr.</p>)}
      {unfolded && canReply && (
        <div className="pl-7">
          <MessageBox
            address={to}
            agent={agent}
            sent={sent.filter((m) => (to ? m.to === to : !m.to || m.to === agent.address))}
            placeholder={fleet.overlord ? 'Reply to the Robot Overlord. ⌘ Enter sends.' : `Reply to ${agent.address}, as if typed in its tab. ⌘ Enter sends.`}
            now={now}
            autoFocus={focus}
            onSending={(_text, id) => onReplying(agent, id, key)}
          />
        </div>
      )}
    </li>
  );
}

// The fleets waiting on the user, highest priority first: an agent blocked
// or failed, a question it asked, or an answer the user hasn't read.
// "3 new answers · 1 question": what a folded list holds.
const COUNTED = [['blocked', 'blocked', 'blocked'], ['error', 'in error', 'in error'], ['question', 'question', 'questions'], ['answer', 'new answer', 'new answers'], ['woken', 'back from a snooze', 'back from a snooze'], ['added', 'added by you', 'added by you'], ['idle', 'with nothing running', 'with nothing running']];
function summary(needs) {
  return COUNTED.map(([why, one, many]) => [needs.filter((n) => n.why === why).length, one, many])
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => `${count} ${count === 1 ? one : many}`)
    .join(' · ');
}

// The agents whose "Needs you" entries the user has open, like conversations,
// kept by the page so closing the dropdown doesn't fold them: an entry starts
// folded to one line unless the user opened that agent's entry before (its
// next answer arrives open, where they're looking) or left a reply draft, or
// an answer to its prompt, unsent. Folding it or "Got it" closes it.
export function useOpened(needs, loaded) {
  const [opened, setOpened] = useState(() => new Set());
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !loaded) return;
    seeded.current = true;
    const hasDraft = ({ fleet, agent }) => drafts.get(draftKey(fleet.overlord ? undefined : agent.address))
      || (agent.prompt && drafts.get(answerDraftKey(agent.address, agent.prompt.signature)));
    setOpened(new Set(needs.filter(hasDraft).map((n) => n.agent.address)));
  }, [loaded, needs]);
  const unfold = useCallback((address, on) => setOpened((old) => {
    const next = new Set(old);
    if (on) next.add(address);
    else next.delete(address);
    return next;
  }), []);
  return { opened, unfold };
}

// The "Needs you" list, in the top bar's dropdown: a count and summary, then
// one entry per agent waiting on the user (a lead, or a worker blocked on a prompt), urgent fleets first, then highest
// priority first.
export function NeedsYou({ needs, canFocus, showMenu, quiet, opened, unfold, sent, now, onGotIt, onReplying, onSnooze, onCloseFleet }) {
  // Entries coming and going move the others into place instead of jumping.
  const [list] = useSlide();
  return (
    <div className="needs">
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold">Needs you{needs.length ? ` (${needs.length})` : ''}</h2>
        {needs.length > 0 && <span className="need-summary mr-auto text-sm text-warning">{summary(needs)}</span>}
        <span className="ml-auto text-xs text-muted-foreground">{quiet}</span>
        {showMenu}
        {canFocus && (
          <Button asChild size="xs" title="Go through Needs you one card at a time">
            <a href="#/focus"><Crosshair />Focus</a>
          </Button>
        )}
      </div>
      {needs.length ? (
        <ul className="need-list grid" ref={list}>
          {needs.map((need) => (
            <Need
              key={`${need.agent.address}:${need.why}`}
              need={need}
              unfolded={opened.has(need.agent.address)}
              onUnfold={(on) => unfold(need.agent.address, on)}
              sent={sent}
              now={now}
              onGotIt={(agent, key) => {
                unfold(agent.address, false);
                onGotIt(agent, key);
              }}
              onReplying={onReplying}
              onSnooze={onSnooze}
              onCloseFleet={onCloseFleet}
            />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing needs you right now.</p>
      )}
    </div>
  );
}
