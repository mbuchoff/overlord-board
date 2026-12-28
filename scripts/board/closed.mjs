// Recently closed fleets, to reopen later. However a fleet closes (its agent
// exited in its tab, its tab was closed, or it was retired), the board keeps
// what's needed to open it again: for each lead, the conversation to resume
// and how to start it. Reopening starts the fleet in a new tab, on the same
// conversations. Its workers and anything else it left running don't come
// back. Entries stay until the fleet is reopened or the user forgets it.
//
// An agent that has exited can no longer say which conversation it had, so
// the board notes each open fleet's leads as it goes (`noteFleets`), and when a
// fleet is gone from the roster for good (`closedSince`) keeps that note as a
// closed fleet. A fleet suspended from the board isn't "closed": it has its
// own record (suspend.mjs). Nor is one whose leads still run, in another tab
// or none, or whose conversation is open again in another fleet, as after a
// restart.
//
// Each closed fleet is a file in ~/.local/share/robot-overlord/closed, named
// after its old tab id. It holds no environment and no secrets.
//
// Run directly, for overlord.sh:
//   node closed.mjs show <id or name> | resumable <id or name> | remove <id> | list
import { readdir, readFile, rename, rm, writeFile, mkdir } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readSnooze } from './snooze.mjs';
import { claudeArgs, claudeSettings, leadRecord, resumable } from './suspend.mjs';
import { readTail, sessionOf } from './transcript.mjs';

const dataDir = () => process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
export const closedDir = () => process.env.OVERLORD_CLOSED_DIR || path.join(dataDir(), 'robot-overlord', 'closed');
// Where a board keeps its notes on the open fleets, so a fleet that closed
// while it was down is still caught when it starts.
export const watchFile = (board) => process.env.OVERLORD_WATCH_FILE || path.join(dataDir(), 'robot-overlord', `watching-${board}.json`);

const RESUMABLE = new Set(['claude-code', 'codex']);
const fleetName = (fleet) => readSnooze(fleet.name)?.name ?? fleet.name;

// The board's notes on the open fleets, from this look at them: for each
// fleet (by tab id) its name, priority and leads. `leadsOf(fleet)` gives what
// reopening each of its Claude and Codex leads needs, or null when it can't
// say this time; then the last note stands.
export async function noteFleets(fleets, before, leadsOf) {
  const notes = {};
  for (const fleet of fleets) {
    if (!fleet.id || fleet.overlord) continue;
    const leads = await leadsOf(fleet).catch(() => null);
    const kept = leads?.length ? leads : before[fleet.id]?.leads;
    if (kept?.length) notes[fleet.id] = { name: fleetName(fleet), priority: fleet.priority, leads: kept };
  }
  return notes;
}

// The fleets noted before that have closed since: their tab is gone, they
// weren't suspended, none of their leads runs anywhere, and none of their
// conversations is open in a fleet noted now.
export function closedSince(before, now, { running, suspended }) {
  const open = new Set(Object.values(now).flatMap((note) => note.leads.map((lead) => lead.session)));
  return Object.entries(before)
    .filter(([id, note]) => !now[id] && !suspended.has(id)
      && !note.leads.some((lead) => running.has(lead.address) || open.has(lead.session)))
    .map(([id, note]) => ({ id, ...note }));
}

// What reopening a lead needs, while it runs. `facts` is its `hc get --json`;
// a Claude lead also says where its transcript is, to read its settings from
// when it closes.
export async function noteLead(facts) {
  const record = await leadRecord(facts);
  if (record.app !== 'claude-code') return record;
  const session = await sessionOf(facts.foreground.pid).catch(() => null);
  return { ...record, transcript: session?.file ?? null };
}

// The command that reopens a closed Claude lead as it last ran: its settings
// may have changed since it was first noted.
export async function finalLead(lead) {
  const { transcript, ...rest } = lead;
  if (lead.app !== 'claude-code' || !transcript) return rest;
  const tail = await readTail(transcript).catch(() => null);
  return tail == null ? rest : { ...rest, argv: claudeArgs(lead.session, claudeSettings(tail)) };
}

// Replace `file` in one step, so a reader never sees half of it. Each writer
// has its own temporary file: the stable and dev boards write the same files
// at the same moment, and with a shared one, the slower rename finds it gone.
let writes = 0;
async function writeWhole(file, text) {
  const temporary = `${file}.${process.pid}-${++writes}.tmp`;
  await writeFile(temporary, text, { mode: 0o600 });
  await rename(temporary, file).catch(async (error) => {
    await rm(temporary, { force: true });
    throw error;
  });
}

// Keep a closed fleet, unless it's kept already. An older entry for any of
// its conversations goes: the same conversation is listed once.
export async function saveClosed(dir, { id, name, priority, leads }, now = Date.now()) {
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${id}.json`);
  const existing = await readFile(file, 'utf8').then(JSON.parse, () => null);
  if (existing) return existing;
  const sessions = new Set(leads.map((lead) => lead.session));
  for (const other of await listClosed(dir)) {
    if (other.leads.some((lead) => sessions.has(lead.session))) await removeClosed(dir, other.id);
  }
  const record = { version: 1, id, name, priority, closed_at: now, leads };
  await writeWhole(file, `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

// Every closed fleet, the latest closed first.
export async function listClosed(dir) {
  const names = await readdir(dir).catch(() => []);
  const records = await Promise.all(names.filter((n) => n.endsWith('.json')).map((n) => readFile(path.join(dir, n), 'utf8').then(JSON.parse, () => null)));
  return records.filter(Boolean).sort((a, b) => b.closed_at - a.closed_at);
}

export async function removeClosed(dir, id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`not a closed fleet's id: ${id}`);
  await rm(path.join(dir, `${id}.json`), { force: true });
}

// A closed fleet by its id or name: the latest closed of that name.
export async function findClosed(dir, key) {
  return (await listClosed(dir)).find((r) => r.id === key || r.name === key) ?? null;
}

// The closed fleets whose conversation is open in a fleet noted now: they
// were reopened some other way, so they aren't closed any more.
export function reopened(closed, now) {
  const open = new Set(Object.values(now).flatMap((note) => note.leads.map((lead) => lead.session)));
  return closed.filter((record) => record.leads.some((lead) => open.has(lead.session)));
}

export async function readWatch(file) {
  return readFile(file, 'utf8').then(JSON.parse, () => ({}));
}

export async function writeWatch(file, notes) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeWhole(file, `${JSON.stringify(notes)}\n`);
}

// Compare resolved paths so this command also works through symlinks.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [command, ...args] = process.argv.slice(2);
  const dir = closedDir();
  try {
    if ((command === 'show' || command === 'resumable') && args.length === 1) {
      const record = await findClosed(dir, args[0]);
      if (!record) {
        console.error(`no closed fleet ${args[0]}`);
        process.exit(3);
      }
      console.log(JSON.stringify(command === 'show' ? record : await resumable(record)));
    } else if (command === 'remove' && args.length === 1) {
      await removeClosed(dir, args[0]);
    } else if (command === 'list') {
      console.log(JSON.stringify(await listClosed(dir)));
    } else {
      console.error('usage: node closed.mjs show <id or name> | resumable <id or name> | remove <id> | list');
      process.exit(2);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(error.exitCode ?? 1);
  }
}
