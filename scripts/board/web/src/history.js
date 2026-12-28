// An agent's conversation as focus mode shows it: pages of messages from
// GET /api/history, oldest first, each { id, who: 'you'|'agent'|'note', text, at }.

export const keyOf = (message) => message.id ?? `${message.who}@${message.at}:${message.text.slice(0, 40)}`;

// The messages shown with a newer or earlier page merged in: each once, the
// latest copy of it, in time order.
export function mergeMessages(shown, page) {
  const byKey = new Map(shown.map((message) => [keyOf(message), message]));
  for (const message of page) byKey.set(keyOf(message), message);
  return [...byKey.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

// Where what's new starts: the index just after the user's last message, -1
// when nothing has come since it, or 0 when no message from the user is shown.
// With `cleared` (ms), what the user dealt with up to then isn't new either.
export function firstNew(messages, cleared = null) {
  const start = firstSinceUser(messages);
  if (start < 0 || cleared == null) return start;
  return messages.findIndex((message, i) => i >= start && (message.at ?? Infinity) > cleared);
}

// A new effort level (/effort, as the effort button types it) and Claude Code's
// answer to it: a setting, neither a reply from the user nor anything new.
const isEffortChange = ({ who, text }) => (who === 'you' && /^\/effort\b/.test(text)) || (who === 'note' && text.startsWith('Set effort level to '));

function firstSinceUser(messages) {
  const start = messages.findLastIndex((message) => message.who === 'you' && !isEffortChange(message)) + 1;
  return messages.slice(start).every(isEffortChange) ? -1 : start;
}

// What the agent is doing after the last message, shown at the end of its
// conversation so the user can tell their message is being worked on:
// 'working' while Herdr counts it as working (with what it says it's doing,
// and since when), 'sent' while a message the user just sent from the page
// hasn't reached the conversation and the agent hasn't started on it yet, or
// null. An agent the board shows as done while a background shell still runs
// isn't working.
export function activityOf(agent, sentWaiting = false) {
  if (agent?.state === 'working') return { kind: 'working', since: agent.since_ms ?? null, what: agent.msg || null };
  if (sentWaiting && agent?.state !== 'blocked' && agent?.state !== 'error') return { kind: 'sent' };
  return null;
}
