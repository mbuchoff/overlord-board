import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { LatestMessage } from './LatestMessage.jsx';
import { activityOf, firstNew, keyOf, mergeMessages } from './history.js';
import { ago, agoText } from './format.js';

const PAGE = 40;

async function fetchPage(address, before) {
  const query = new URLSearchParams({ address, limit: String(PAGE) });
  if (before != null) query.set('before', String(before));
  const response = await fetch(`/api/history?${query}`);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `The board said ${response.status}.`);
  return body;
}

// An agent's conversation, loaded a page at a time: the newest page again
// whenever the agent changes (`changed`), and earlier pages on request.
function useConversation(address, changed) {
  const [state, setState] = useState({ messages: [], more: false, loaded: false, unavailable: false, error: null });
  const latest = useCallback(async () => {
    try {
      const page = await fetchPage(address);
      setState((s) => ({
        messages: mergeMessages(s.messages, page.messages),
        // Once earlier pages are shown, whether there's more is theirs to say.
        more: s.loaded ? s.more : page.more,
        loaded: true,
        unavailable: Boolean(page.unavailable),
        error: null,
      }));
    } catch (e) {
      setState((s) => ({ ...s, loaded: true, error: e.message }));
    }
  }, [address]);
  useEffect(() => {
    latest();
  }, [latest, changed]);
  const earlier = useCallback(async () => {
    const oldest = state.messages.find((m) => m.at != null)?.at;
    const page = await fetchPage(address, oldest);
    setState((s) => ({ ...s, messages: mergeMessages(s.messages, page.messages), more: page.more }));
  }, [address, state.messages]);
  return { ...state, earlier };
}

function Message({ message, from, now, question, questionElsewhere }) {
  if (message.who === 'note') {
    return (
      <details className="note group text-xs text-muted-foreground">
        <summary className="cursor-pointer list-none truncate marker:hidden">
          <span className="mr-1.5 opacity-70">{message.at ? agoText(message.at, now) : ''}</span>{message.text.split('\n')[0]}
        </summary>
        <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</p>
      </details>
    );
  }
  if (message.who === 'you') {
    return (
      <div className="you ml-auto max-w-[85%] min-w-0 justify-self-end rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground">
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</p>
      </div>
    );
  }
  // The agent's open question, at the end of its last reply, stands out.
  const asks = question && message.text.trim().endsWith(question.trim());
  const body = asks ? message.text.trim().slice(0, -question.trim().length).trim() : message.text;
  if (!body && (!asks || questionElsewhere)) return null;
  return (
    <div className={cn('agent latest grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 text-sm', !message.final && 'text-muted-foreground')}>
      {body && <LatestMessage text={body} whole from={from} />}
      {asks && !questionElsewhere && (
        <div className="rounded-md border-l-4 border-warning bg-warning/10 px-3 py-2 font-medium text-foreground">
          <LatestMessage text={question} whole from={from} />
        </div>
      )}
    </div>
  );
}

// What the agent is doing now, after its last message, as a messaging app
// shows the other side typing: a spinner while it works (with what it says
// it's doing, and for how long), or that a message just sent hasn't reached
// it yet.
function Activity({ activity, now }) {
  if (!activity) return null;
  const working = activity.kind === 'working';
  const long = working && activity.since != null && now - activity.since >= 60000;
  return (
    <div className="agent-activity flex min-w-0 items-center gap-2 text-sm text-muted-foreground" role="status" aria-live="polite">
      <Loader2 className={cn('size-4 shrink-0 animate-spin', working && 'text-success')} aria-hidden="true" />
      {working ? (
        <span className="min-w-0 truncate">
          <span className="font-medium text-foreground">Working…</span>
          {activity.what && <span title={activity.what}> {activity.what}</span>}
          {long && <span className="text-xs"> · for {ago(activity.since, now)}</span>}
        </span>
      ) : (
        <span>Sent · waiting for it to start</span>
      )}
    </div>
  );
}

// The conversation with an agent, as in a messaging app: earlier messages
// above (Show earlier loads more), and the page opens where what's new since
// the user's last message starts. New messages are added at the bottom
// without moving what the user is reading. Renders `fallback` when the
// board can't read this agent's conversation.
//
// `contained` scrolls it in a box of its own, not the page, and there, while
// the user is at the latest message, a new one comes into view as it arrives.
// `questionElsewhere` leaves the open question out of the last reply, for a
// page that shows it on its own.
// `sentNow`: messages the user just sent from the page, shown after the rest
// (and brought into view) until the conversation has them.
export function Conversation({ agent, question, now, fallback, contained = false, questionElsewhere = false, sentNow = [] }) {
  const changed = `${agent.turn}|${agent.state}|${agent.reply?.at}|${agent.latest}`;
  const { messages, more, loaded, unavailable, error, earlier } = useConversation(agent.address, changed);
  const cleared = agent.reply?.cleared_at ?? null;
  const start = firstNew(messages, cleared);
  const newMark = useRef(null);
  const last = useRef(null);
  const placed = useRef(false);
  const box = useRef(null);
  const scroller = () => (contained ? box.current : window);
  // Scroll so `el` starts at the top of what's in view (the box stops at its end).
  const toTop = (el) => {
    if (!contained) return el.scrollIntoView({ block: 'start' });
    const padding = parseFloat(getComputedStyle(box.current).paddingTop) || 0;
    box.current.scrollTop += el.getBoundingClientRect().top - box.current.getBoundingClientRect().top - padding;
  };
  // Open where what's new starts, once: at the new messages, at the top when
  // they're all new, or at the latest when nothing has come since the user's.
  useLayoutEffect(() => {
    if (placed.current || !messages.length) return;
    placed.current = true;
    if (start === 0) scroller()?.scrollTo({ top: 0 });
    else {
      const el = newMark.current ?? last.current;
      if (el) toTop(el);
    }
  }, [messages.length, start]);
  const list = useRef(null);
  // In a box, the user at the latest message follows the conversation: what
  // arrives next comes into view, starting at its top.
  const following = useRef(true);
  const lastKey = messages.length ? keyOf(messages[messages.length - 1]) : null;
  const shownLast = useRef(null);
  useLayoutEffect(() => {
    const before = shownLast.current;
    shownLast.current = lastKey;
    if (!contained || before == null || before === lastKey || !following.current) return;
    // The message after the one that was last; the last one when that one
    // was replaced (a draft reply that became the final one).
    const shown = list.current?.querySelectorAll(':scope > .message') ?? [];
    const was = messages.findIndex((m) => keyOf(m) === before);
    const el = shown[was >= 0 ? was + 1 : shown.length - 1];
    if (el) toTop(el);
  }, [lastKey]);
  // In a box, the user at the latest message sees the agent start working.
  const busy = agent.state === 'working';
  useLayoutEffect(() => {
    if (contained && busy && following.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [busy]);
  const onScroll = () => {
    const el = box.current;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };
  // Earlier messages go in above without moving what's on screen: the
  // message that was first stays where it was.
  const before = useRef(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const showEarlier = async () => {
    const first = list.current?.querySelector(':scope > .message');
    before.current = first ? { el: first, top: first.getBoundingClientRect().top } : null;
    setLoadingEarlier(true);
    try {
      await earlier();
    } finally {
      setLoadingEarlier(false);
    }
  };
  useLayoutEffect(() => {
    if (before.current == null) return;
    scroller()?.scrollBy(0, before.current.el.getBoundingClientRect().top - before.current.top);
    before.current = null;
  }, [messages[0]?.id]);

  // Once the conversation has a message, it shows there instead.
  const arrived = (sent) => messages.some((m) => m.who === 'you' && m.at >= sent.at - 5000 && m.text.trim() === sent.text.trim());
  const waiting = sentNow.filter((sent) => !arrived(sent));
  const lastSent = useRef(null);
  useLayoutEffect(() => {
    if (waiting.length) lastSent.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [waiting.length]);
  const justSent = waiting.map((message, i) => (
    <div key={`sent${message.at}`} className="sent-now grid min-w-0 grid-cols-[minmax(0,1fr)] animate-in fade-in slide-in-from-bottom-2 duration-300" ref={i === waiting.length - 1 ? lastSent : undefined}>
      <Message message={message} from={agent.address} now={now} />
    </div>
  ));
  const status = <Activity activity={activityOf(agent, waiting.length > 0)} now={now} />;
  if (loaded && (unavailable || (!messages.length && !error))) return <>{fallback}{justSent}{status}</>;
  const lastAgent = messages.findLastIndex((m) => m.who === 'agent');
  const conversation = (
    <div className="conversation grid grid-cols-[minmax(0,1fr)] gap-4 [overflow-anchor:none]" ref={list}>
      {more && (
        <Button variant="ghost" size="sm" className="justify-self-center text-muted-foreground" disabled={loadingEarlier} onClick={showEarlier}>
          {loadingEarlier ? 'Loading…' : 'Show earlier messages'}
        </Button>
      )}
      {!loaded && <p className="text-sm text-muted-foreground">Loading the conversation…</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {messages.map((message, i) => (
        <div key={message.id ?? `${message.who}${message.at}${i}`} className="message grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 scroll-mt-[calc(var(--topbar-h,56px)+12px)]" ref={i === messages.length - 1 ? last : undefined}>
          {i === start && start > 0 && (
            <div ref={newMark} className="new-mark flex scroll-mt-[calc(var(--topbar-h,56px)+12px)] items-center gap-3 text-xs font-medium text-info">
              <span className="h-px flex-1 bg-info/40" />{cleared != null && messages[start - 1]?.who !== 'you' ? 'New since you last cleared it' : 'New since your last message'}<span className="h-px flex-1 bg-info/40" />
            </div>
          )}
          <Message message={message} from={agent.address} now={now} question={i === lastAgent ? question : null} questionElsewhere={questionElsewhere} />
        </div>
      ))}
      {justSent}
      {status}
    </div>
  );
  if (!contained) return conversation;
  return (
    <div ref={box} onScroll={onScroll} className="conversation-box max-h-[70vh] overflow-auto rounded-lg border p-3">
      {conversation}
    </div>
  );
}
