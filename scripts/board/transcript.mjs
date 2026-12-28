// A Claude Code agent's latest reply, as the markdown it wrote, from its
// session transcript. The screen shows replies already formatted for the
// terminal, which loses the markdown.
//
// Claude Code keeps ~/.claude/sessions/<pid>.json for each running process,
// naming its session, and writes the session to
// ~/.claude/projects/<folder>/<session>.jsonl, one JSON entry per line.
import { createReadStream } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { linksIn, newestLinks } from './artifacts.mjs';

const TAIL_BYTES = 2 * 1024 * 1024;
const claudeHome = path.join(os.homedir(), '.claude');

// A transcript's entries, newest first, leaving out subagents' entries and
// the first line of a tail, which is usually cut.
function* newestFirst(tail) {
  const lines = tail.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (entry && !entry.isSidechain) yield entry;
  }
}

// The text the agent wrote in an entry, or '' if it wrote none there.
function textOf(entry) {
  const content = entry.type === 'assistant' ? entry.message?.content : null;
  if (!Array.isArray(content)) return '';
  return content.filter((block) => block.type === 'text').map((block) => block.text).join('').trim();
}

// The text of the last reply in the end of a transcript: the last entry the
// agent itself wrote that has text. Null if there is none.
export function lastReply(tail) {
  for (const entry of newestFirst(tail)) {
    const text = textOf(entry);
    if (text) return text;
  }
  return null;
}

// hc's note that an agent this one started has exited normally.
const EXITED_NORMALLY = /^<hc>\S+(?: \S+)? exited \(exit 0\)\.[^<]*<\/hc>$/;
// A note hc types in about an agent the overlord started, or that agent's report.
const FLEET_NOTE = /^<hc(?: from="[^"]*")?>[\s\S]*<\/hc>$/;

// What was asked of the agent in one entry: a message typed or sent to it,
// including one that arrived while it worked. Null for anything else, such as
// a tool's result or Claude Code's own notes.
function promptOf(entry) {
  if (entry.type === 'attachment') return entry.attachment?.type === 'queued_command' ? String(entry.attachment.prompt ?? '') : null;
  if (entry.type !== 'user' || entry.isMeta) return null;
  const content = entry.message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.some((block) => block.type === 'tool_result')) return null;
  return content.filter((block) => block.type === 'text').map((block) => block.text).join('');
}

// The reply the agent ended its last finished turn with, and when it gave it
// (ms): the last text before the last turn's end. While the agent works on a
// new message, that's still the reply it gave before the message. Null if no
// turn ends in the tail. It's quiet when all that turn answered was hc's
// notes about agents it started and it said nothing they don't (quietTurn):
// the board doesn't call that a new answer.
// With sinceUser (for the overlord, which hears from agents between the
// user's messages), it's every reply it finished since the user's last
// message, oldest first and split by rules, leaving out quiet ones; when
// that's more than one, `parts` has each ({ text, at }), so the page can leave
// out those the user has dealt with.
export function finishedReply(tail, { sinceUser = false } = {}) {
  const turns = finishedTurns(tail, sinceUser ? MAX_TURNS : 1);
  if (!turns.length) return null;
  const [last] = turns;
  if (!sinceUser) return { text: last.text, at: last.at, quiet: last.quiet };
  const said = turns.filter((turn) => !turn.quiet).reverse();
  const shown = said.length ? said : [last];
  return {
    text: shown.map((turn) => turn.text).join('\n\n---\n\n'),
    at: shown[shown.length - 1].at,
    quiet: last.quiet,
    ...(shown.length > 1 ? { parts: shown.map(({ text, at }) => ({ text, at })) } : {}),
  };
}

// What led up to an agent's last finished reply, for judging whether that
// reply needs the user (needless.mjs): its few replies before it, oldest first
// (`earlier`), the user's last message (`user`, '' when it's further back), and
// when the agent first answered that (`user_at`, null then).
const MAX_EARLIER = 4;
const MAX_BACK = 30;
// Another agent's message that arrives as pasted text isn't the user's either.
const FROM_AGENT = /^(?:<cross-session-message|\[Cross-session delivery notice\]|Another Claude session sent|<system-reminder>|<local-command|Caveat:)/;
export function leadUp(tail) {
  const turns = finishedTurns(tail, MAX_BACK, { past: true });
  const typed = (turn) => turn.prompts
    .map((prompt) => prompt.replace(/<\/?pasted_content[^>]*>/g, '').trim())
    .filter((prompt) => prompt && !NOT_THE_USER.test(prompt) && !FROM_AGENT.test(prompt));
  const last = turns.find((turn) => typed(turn).length);
  return {
    earlier: turns.slice(1, MAX_EARLIER + 1).map((turn) => turn.text).reverse(),
    user: last ? typed(last).reverse().join('\n') : '',
    user_at: last?.at ?? null,
  };
}

// The most finished turns the overlord's reply gathers since the user's last message.
const MAX_TURNS = 12;

// What wasn't the user: hc's notes and agents' reports, Claude Code's
// notifications, and the note on a summarized conversation.
const NOT_THE_USER = /^<(?:hc[\s>]|task-notification>|agent-message|artifact-content-authored-by-others)/;

// The agent's finished turns, newest first, back to the latest one that held
// a message from the user (with it) and at most `max` of them: each with the
// reply it ended with, when, what was asked in it (`prompts`, newest first) and
// whether it was quiet. With `past`, it goes on past the user's message.
function finishedTurns(tail, max, { past = false } = {}) {
  const turns = [];
  let turn = null;
  for (const entry of newestFirst(tail)) {
    const ends = entry.type === 'system' && entry.subtype === 'turn_duration';
    if (ends) {
      if ((turn?.fromUser && !past) || turns.length >= max) break;
      turn = { text: null, at: null, prompts: [], fromUser: false };
      turns.push(turn);
      continue;
    }
    if (!turn) continue;
    if (!turn.text) {
      const text = textOf(entry);
      if (text) [turn.text, turn.at] = [text, Date.parse(entry.timestamp) || null];
      continue;
    }
    if (entry.isCompactSummary) continue;
    const prompt = promptOf(entry);
    if (prompt == null) continue;
    turn.prompts.push(prompt.trim());
    if (!NOT_THE_USER.test(prompt.trim())) turn.fromUser = true;
  }
  return turns
    .filter((t) => t.text)
    .map(({ text, at, prompts, fromUser }) => ({ text, at, prompts, fromUser, quiet: quietTurn(prompts, text) }));
}

// The most a reply to fleets' notes can say and still be quiet: one short line.
const QUIET_REPLY_CHARS = 160;

// Whether a turn answered only fleets' hc notes and said nothing they don't:
// any reply to notes that agents exited normally (the user closed them), or a
// one-line reply to notes that one is stuck, failed or reported back, which
// the user reads in the fleet itself.
function quietTurn(prompts, text) {
  if (!prompts.length || !prompts.every((prompt) => FLEET_NOTE.test(prompt))) return false;
  if (prompts.every((prompt) => EXITED_NORMALLY.test(prompt))) return true;
  const reply = text.trim();
  return !reply.includes('\n') && reply.length <= QUIET_REPLY_CHARS;
}

// The line in a scheduled run's message (jobs.mjs) where the user's words end
// and the board's own instructions start.
export const ABOUT_RUN = '--- About this scheduled run ---';

// A scheduled run's message as the page shows it, without those
// instructions; null for any other message.
export function scheduledNote(text) {
  const m = /^\[Scheduled run: (.*)\]\n/.exec(text);
  return m && text.includes(ABOUT_RUN) ? { who: 'note', text: `Scheduled run: ${m[1]}\n\n${text.slice(m[0].length, text.indexOf(ABOUT_RUN)).trim()}` } : null;
}

// The same for an email trigger's message to the fleet it started earlier
// (repeatFor in triggers.mjs): the emails it brings, without the instructions.
export const ABOUT_REPEAT = '--- About this message ---';
const repeatNote = (text) => {
  const m = /^\[Email trigger: (.*)\]\n/.exec(text);
  return m && text.includes(ABOUT_REPEAT) ? { who: 'note', text: `Email trigger: ${m[1]}\n\n${text.slice(m[0].length, text.indexOf(ABOUT_REPEAT)).trim()}` } : null;
};

// How many tokens of context the agent's last answer was given with, from
// the end of its transcript: 0 if that isn't there.
export function contextTokens(tail) {
  for (const entry of newestFirst(tail)) {
    if (entry.isCompactSummary) return 0;
    const usage = entry.type === 'assistant' ? entry.message?.usage : null;
    if (usage) return (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  }
  return 0;
}

// One message the user typed or sent (who: 'you'), a note an agent or
// Claude Code sent it ('note'), or null for what isn't part of the
// conversation: Claude Code's notifications and the note on a summary.
function messageOf(prompt) {
  const text = prompt.trim();
  if (/^<(?:task-notification>|artifact-content-authored-by-others)/.test(text)) return null;
  // Claude Code wraps a long message that arrives at once as pasted text.
  const bare = text.replace(/<\/?pasted_content[^>]*>/g, '').trim();
  const byItself = scheduledNote(bare) ?? repeatNote(bare);
  if (byItself) return byItself;
  const from = /^<hc from="([^"]*)">([\s\S]*)<\/hc>$/.exec(text);
  if (from) return { who: 'note', text: `${from[1]}: ${from[2].trim()}` };
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text);
  if (command) return { who: 'you', text: [command[1], /<command-args>([^<]*)<\/command-args>/.exec(text)?.[1]].filter(Boolean).join(' ').trim() };
  if (/^<(?!pasted_content)/.test(text)) return { who: 'note', text: text.replace(/<[^>]+>/g, '').trim() };
  return { who: 'you', text: bare.replace(/^\[Overlord Board\]\s*/, '') };
}

// An agent's conversation from the end of its transcript, oldest first: the
// user's messages, every reply the agent wrote (final marks the last of a
// turn) and notes it was sent. Only what came before `before` (ms), and at
// most the last `limit` of that; more says whether there was more.
export function conversation(tail, { before = Infinity, limit = 40 } = {}) {
  const all = [...newestFirst(tail)].reverse();
  const messages = [];
  let reply = null;
  for (const entry of all) {
    if (entry.type === 'system' && entry.subtype === 'turn_duration') {
      if (reply) reply.final = true;
      reply = null;
      continue;
    }
    const at = Date.parse(entry.timestamp) || null;
    const text = textOf(entry);
    if (text) {
      reply = { id: entry.uuid ?? null, who: 'agent', text, at, final: false };
      messages.push(reply);
      continue;
    }
    if (entry.isCompactSummary) continue;
    const prompt = promptOf(entry);
    const message = prompt == null ? null : messageOf(prompt);
    if (message?.text) {
      messages.push({ id: entry.uuid ?? null, ...message, at });
      reply = null;
    }
  }
  // A reply the user answered mid-turn still ended what the agent said then.
  for (let i = 0; i < messages.length - 1; i++) {
    if (messages[i].who === 'agent' && messages[i + 1].who !== 'agent') messages[i].final = true;
  }
  const earlier = messages.filter((m) => m.at == null || m.at < before);
  return { messages: earlier.slice(-limit), more: earlier.length > limit };
}

// A page of the conversation in a transcript file, as conversation() gives
// it (or `parse`, for another agent's format), reading further back from the
// end until the page is full or the whole file is read.
const HISTORY_MAX_BYTES = 128 * 1024 * 1024;
export async function historyOf(file, { before = Infinity, limit = 40 } = {}, parse = conversation) {
  const { size } = await stat(file);
  for (let bytes = TAIL_BYTES; ; bytes *= 4) {
    const page = parse(await readTail(file, bytes), { before, limit });
    const whole = bytes >= size;
    if (page.more || whole || bytes >= HISTORY_MAX_BYTES) return { messages: page.messages, more: page.more || !whole };
  }
}

// Whether this end of a transcript goes back far enough for the overlord's
// reply: to the user's last message, or to as many replies as it shows.
export function reachesUser(tail) {
  const turns = finishedTurns(tail, MAX_TURNS);
  return turns.length >= MAX_TURNS || turns.some((turn) => turn.fromUser);
}

// How far back the board reads for the overlord's reply: big tool results,
// such as screenshots, can push the user's message out of a shorter end.
const SINCE_USER_BYTES = 32 * 1024 * 1024;

// When the agent's last turn ended (ms), if nothing has been asked of it
// since: no prompt from the user, and no background shell's result come back.
// It's then waiting on the user, even while a background shell still runs and
// Herdr counts it as working. Null while a turn is under way.
export function turnEnded(tail) {
  for (const entry of newestFirst(tail)) {
    if (entry.type === 'system' && entry.subtype === 'turn_duration') return { at: Date.parse(entry.timestamp) || null };
    if (entry.type === 'user' || entry.type === 'assistant') return null;
  }
  return null;
}

// Whether the Claude Code process with this pid is between turns, from the
// end of its transcript: { at } when its last turn ended, or null.
export async function claudeTurnEnded(pid) {
  try {
    const file = await transcriptOf(pid);
    return file ? turnEnded(await readTail(file, 256 * 1024)) : null;
  } catch {
    return null;
  }
}

// What an agent is on in the turn under way: what it was asked since its last
// turn ended, oldest first (`asked`), and what it last wrote since (`said`).
// Both are '' between turns.
export function underWay(tail) {
  const asked = [];
  let said = '';
  for (const entry of newestFirst(tail)) {
    if (entry.type === 'system' && entry.subtype === 'turn_duration') break;
    said ||= textOf(entry);
    const prompt = entry.isCompactSummary ? null : promptOf(entry);
    const message = prompt == null ? null : messageOf(prompt);
    if (message?.text) asked.push(message.text);
  }
  return { asked: asked.reverse().join('\n'), said };
}

export async function readTail(file, bytes = TAIL_BYTES) {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    return buffer.toString('utf8');
  } finally {
    await handle.close();
  }
}

// The session of the Claude Code process with this pid: its id, the folder
// it runs in, and its transcript (null if it can't be found).
export async function sessionOf(pid) {
  const session = JSON.parse(await readFile(path.join(claudeHome, 'sessions', `${pid}.json`), 'utf8'));
  return { sessionId: session.sessionId, cwd: session.cwd, file: await transcriptFile(session) };
}

// The transcript of the Claude Code process with this pid, or null.
async function transcriptOf(pid) {
  return (await sessionOf(pid)).file;
}

async function transcriptFile(session) {
  const name = `${session.sessionId}.jsonl`;
  const projects = path.join(claudeHome, 'projects');
  const usual = path.join(projects, String(session.cwd).replace(/[^A-Za-z0-9]/g, '-'), name);
  try {
    await (await open(usual, 'r')).close();
    return usual;
  } catch {
    for (const dir of await readdir(projects)) {
      const file = path.join(projects, dir, name);
      try {
        await (await open(file, 'r')).close();
        return file;
      } catch {
        // not in this folder
      }
    }
  }
  return null;
}

// Every link in the agent's replies, newest first, once each, with when it
// last gave it (ms): [{ label, href, at }].
export function mentionedLinks(tail) {
  const seen = new Map();
  for (const entry of newestFirst(tail)) {
    for (const link of linksIn(textOf(entry))) {
      if (!seen.has(link.href)) seen.set(link.href, { ...link, at: Date.parse(entry.timestamp) || null });
    }
  }
  return [...seen.values()];
}

// Every link in the replies of a whole transcript, as mentionedLinks gives
// those at its end: for a file the agent linked further back than the end the
// board reads. It reads a line at a time and parses only lines with a link.
export async function transcriptLinks(file) {
  const entries = [];
  const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.includes('](')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || entry.isSidechain) continue;
    const at = Date.parse(entry.timestamp) || null;
    entries.push(linksIn(textOf(entry)).map((link) => ({ ...link, at })));
  }
  return newestLinks(entries.reverse().flat());
}

// The Claude Code process with this pid's latest reply (text), the reply it
// finished its last turn with ({ text, at }), the links in its replies and the
// transcript they're from (file), what led up to that reply (before, from
// leadUp) and what it's on now (now, from underWay); null or empty when unknown, or when its
// transcript can't be found or read.
export async function claudeReplies(pid, { sinceUser = false } = {}) {
  try {
    const file = await transcriptOf(pid);
    if (!file) return { latest: null, finished: null, links: [], file: null };
    const tail = await readTail(file);
    let back = tail;
    const { size } = sinceUser ? await stat(file) : { size: 0 };
    // Stop once a read covered the whole file.
    for (let bytes = TAIL_BYTES * 4; sinceUser && !reachesUser(back) && bytes / 4 < size && bytes <= SINCE_USER_BYTES; bytes *= 4) {
      back = await readTail(file, bytes);
    }
    return { latest: lastReply(tail), finished: finishedReply(back, { sinceUser }), links: mentionedLinks(tail), file, before: leadUp(sinceUser ? back : tail), now: underWay(tail) };
  } catch {
    return { latest: null, finished: null, links: [], file: null };
  }
}
