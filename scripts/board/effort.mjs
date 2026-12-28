// A Claude agent's reasoning effort, for the effort button in its message boxes
// and the fleet page's Effort picker: the level it runs at now, and whether
// CLAUDE_CODE_EFFORT_LEVEL fixed it when it started (then /effort in its tab
// can't change it).

export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

const SET = /<local-command-stdout>Set effort level to ([a-z]+)\b/;

// Whether an entry starts a turn: something asked of the agent, not a tool's result.
function startsTurn({ type, isMeta, message }) {
  if (type !== 'user' || isMeta) return false;
  return !Array.isArray(message?.content) || !message.content.some((block) => block.type === 'tool_result');
}

// The level a session runs at, from the end of its transcript: the later of
// the last /effort that took and the level of its last reply. null when
// neither is there, as in a session that hasn't answered anything yet.
// `picked` ({ level, at }, ms) is one typed from the page while the agent
// worked: Claude Code takes it at once, for the next turn on, and writes
// nothing in the transcript. It stands until a turn begun since, or a later
// /effort, says otherwise.
export function effortOf(tail, picked = null) {
  let effort = null;
  // When the turn that `effort` comes from began, or its /effort was typed.
  let since = null;
  let turn = null;
  for (const line of tail.split('\n')) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || entry.isSidechain) continue;
    if (startsTurn(entry)) turn = Date.parse(entry.timestamp);
    if (entry.type === 'assistant' && entry.effort) {
      [effort, since] = [entry.effort, turn];
    } else if (entry.type === 'user' && typeof entry.message?.content === 'string') {
      const set = entry.message.content.match(SET)?.[1];
      if (set) [effort, since] = [set, turn];
    }
  }
  return picked && !(since > picked.at) ? picked.level : effort;
}

// Type an /effort in the tab of the agent `hc get` gives as `agent`. Herdr can
// count it as a turn of a quiet agent's, which would show an answer the user
// has read as new again, so that turn is marked read before it comes, and the
// mark goes back when none does: the agent's next answer is then new.
// `type()` types it, `markRead(turn)` marks the turns up to that one read, and
// `tookTurn()` says whether the agent's turn went up.
export async function typeUnnoticed(agent, { type, markRead, tookTurn }) {
  const read = agent.status?.state !== 'working' && Number(agent.labels?.['herdr.seen'] ?? NaN) >= agent.turn;
  if (!read) return type();
  let took = false;
  await markRead(agent.turn + 1);
  try {
    await type();
    took = await tookTurn();
  } finally {
    if (!took) await markRead(agent.turn);
  }
  return undefined;
}

// The level CLAUDE_CODE_EFFORT_LEVEL fixed for a process, or null, given what
// `ps` prints for it with its environment (`withEnv`) and without (`command`).
// Only the environment, after the command, counts: a task that only mentions
// the variable doesn't lock anything.
export function lockedEffort(withEnv, command) {
  const env = withEnv.startsWith(command) ? withEnv.slice(command.length) : withEnv;
  return env.match(/(?:^|\s)CLAUDE_CODE_EFFORT_LEVEL=(\S+)/)?.[1] ?? null;
}

// The level an agent was started at, from its command line, or null.
export function startedAt(argv = []) {
  const at = argv.indexOf('--effort');
  return at >= 0 ? argv[at + 1] ?? null : null;
}
