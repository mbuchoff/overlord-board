// A Codex agent's conversation, from the session file Codex writes:
// ~/.codex/sessions/YYYY/MM/DD/rollout-<local time>-<session id>.jsonl, one
// JSON entry per line, the first naming the session's folder and start.
import { execFile } from 'node:child_process';
import { open, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { linksIn, newestLinks } from './artifacts.mjs';
import { scheduledNote } from './transcript.mjs';

const sessionsDir = path.join(os.homedir(), '.codex', 'sessions');

// What Codex adds to the conversation itself: its instructions and context.
const CODEX_CONTEXT = /^(?:<[a-z_]+>|# AGENTS\.md instructions)/;

function* entries(tail) {
  for (const raw of tail.split('\n')) {
    try {
      const entry = JSON.parse(raw);
      if (entry && typeof entry === 'object') yield entry;
    } catch {
      // the first line of a tail is usually cut
    }
  }
}

// The conversation in the end of a Codex session file, oldest first, as
// transcript.mjs's conversation() gives Claude's: the user's messages and the
// agent's replies (final marks its answer to each message, as opposed to its
// progress notes). Only what came before `before` (ms), the last `limit` of it.
export function codexConversation(tail, { before = Infinity, limit = 40 } = {}) {
  const messages = [];
  let reply = null;
  for (const entry of entries(tail)) {
    const payload = entry.payload ?? {};
    if (entry.type === 'event_msg' && payload.type === 'task_complete') {
      if (reply) reply.final = true;
      reply = null;
      continue;
    }
    if (entry.type !== 'response_item' || payload.type !== 'message') continue;
    const text = (payload.content ?? []).map((part) => part.text ?? '').join('').trim();
    const at = Date.parse(entry.timestamp) || null;
    if (!text) continue;
    if (payload.role === 'user' && !CODEX_CONTEXT.test(text)) {
      messages.push({ id: `you@${at}`, who: 'you', text, ...scheduledNote(text), at });
      reply = null;
    } else if (payload.role === 'assistant') {
      reply = { id: `agent@${at}`, who: 'agent', text, at, final: payload.phase === 'final_answer' };
      messages.push(reply);
    }
  }
  const earlier = messages.filter((m) => m.at == null || m.at < before);
  return { messages: earlier.slice(-limit), more: earlier.length > limit };
}

// What a Codex agent last said, from the end of its session file: latest, its
// newest reply, and finished ({ text, at }), the answer it ended its last turn
// with, which stays in view while it works on the next.
export function codexReplies(tail) {
  const replies = codexConversation(tail, { limit: Infinity }).messages.filter((m) => m.who === 'agent');
  const last = replies.findLast((m) => m.final);
  return { latest: replies.at(-1)?.text ?? null, finished: last ? { text: last.text, at: last.at } : null };
}

// Every link in the answers of a whole Codex session (its final replies, as
// the board reads links from the latest one), newest first, once each: for a
// file it linked further back than the end the board reads.
export function codexLinks(text) {
  const answers = codexConversation(text, { limit: Infinity }).messages.filter((m) => m.who === 'agent' && m.final);
  return newestLinks(answers.reverse().flatMap((m) => linksIn(m.text).map((link) => ({ ...link, at: m.at }))));
}

// Sessions started this close together in one folder can't be told apart by
// when they started.
const TWINS_MS = 60_000;

// Which session a Codex process writes to, of `sessions` ({ file, id, cwd,
// at }): the one `codex resume <id>` names, else the one started in its folder
// soonest after the process started (within a few minutes). Null if none, or
// if another session started in that folder too soon after it to be sure.
export function pickCodexSession(sessions, { cwd, startedAt, argv = [] }) {
  const resumed = argv[argv.indexOf('resume') + 1];
  if (argv.includes('resume') && resumed) return sessions.find((s) => s.id === resumed || s.file.includes(resumed))?.file ?? null;
  const fits = sessions
    .filter((s) => s.cwd === cwd && s.at >= startedAt - 5_000 && s.at <= startedAt + 10 * 60_000)
    .sort((a, b) => a.at - b.at);
  if (fits.length > 1 && fits[1].at - fits[0].at < TWINS_MS) return null;
  return fits[0]?.file ?? null;
}

// The session file named in `lsof -Fn` output for a Codex process, or null.
// A Codex started with --no-daemon keeps its own session file open; one that
// runs through Codex's background service doesn't.
export function heldSessionFile(lsof) {
  const file = String(lsof).split('\n').find((line) => /^n.*\/\.codex\/sessions\/.*\/rollout-[^/]*\.jsonl$/.test(line));
  return file ? file.slice(1) : null;
}

async function firstLine(file) {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.toString('utf8', 0, bytesRead).split('\n')[0];
  } finally {
    await handle.close();
  }
}

async function filesIn(dir) {
  return (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.jsonl')).map((name) => path.join(dir, name));
}

const dayDir = (time) => {
  const d = new Date(time);
  return path.join(sessionsDir, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
};

// The session file of Codex process `pid`, which started at `startedAt` (ms)
// in `cwd` with `argv`, or null: the one it holds open, else the one its
// folder and start time point to.
export async function codexSessionFile({ pid, cwd, startedAt, argv = [] }) {
  if (pid) {
    const lsof = await new Promise((resolve) => {
      execFile('/usr/sbin/lsof', ['-p', String(pid), '-Fn'], { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (_error, stdout) => resolve(stdout ?? ''));
    });
    const held = heldSessionFile(lsof);
    if (held) return held;
  }
  let files;
  if (argv.includes('resume')) {
    const years = await readdir(sessionsDir).catch(() => []);
    const months = (await Promise.all(years.map(async (y) => (await readdir(path.join(sessionsDir, y)).catch(() => [])).map((m) => path.join(sessionsDir, y, m))))).flat();
    const days = (await Promise.all(months.map(async (m) => (await readdir(m).catch(() => [])).map((d) => path.join(m, d))))).flat();
    files = (await Promise.all(days.map(filesIn))).flat();
  } else {
    // Its session starts within minutes of the process: that day, or the next.
    files = (await Promise.all([dayDir(startedAt), dayDir(startedAt + 10 * 60_000)].filter((d, i, all) => all.indexOf(d) === i).map(filesIn))).flat();
  }
  const sessions = (await Promise.all(files.map(async (file) => {
    try {
      const meta = JSON.parse(await firstLine(file));
      if (meta.type !== 'session_meta') return null;
      return { file, id: meta.payload?.id ?? '', cwd: meta.payload?.cwd ?? '', at: Date.parse(meta.payload?.timestamp ?? meta.timestamp) || 0 };
    } catch {
      return null;
    }
  }))).filter(Boolean);
  return pickCodexSession(sessions, { cwd, startedAt, argv });
}
