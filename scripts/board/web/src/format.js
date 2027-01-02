import { track } from './activity.js';
// Small helpers for showing the board's data.

export function ago(ms, now = Date.now()) {
  if (ms == null) return '';
  const m = Math.max(0, Math.floor((now - ms) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m`;
  if (m < 2880) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

export const agoText = (ms, now) => {
  const text = ago(ms, now);
  return text === 'just now' || text === '' ? text : `${text} ago`;
};

export function snoozedUntil(ms) {
  if (ms == null) return 'snoozed until you wake it';
  const d = new Date(ms);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return `snoozed until ${time}`;
  const day = d.toLocaleDateString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric' });
  const midnight = d.getHours() === 0 && d.getMinutes() === 0;
  return `snoozed until ${day}${midnight ? '' : ` ${time}`}`;
}

// A coming time: "9:00 AM" today, "Mon, 12/21 9:00 AM" on another day.
export const nextText = (ms) => snoozedUntil(ms).replace('snoozed until ', '');

// When a suspended fleet comes back: "resumes at 9:00 AM", or on a later day.
export const resumesAt = (ms) => (ms == null ? 'until you resume it' : snoozedUntil(ms).replace('snoozed until', 'resumes'));

// A fleet's name: its tab's, or while it's snoozed the name it had.
export const fleetName = (fleet) => (fleet.snooze ? fleet.snooze.name : (fleet.name ?? '(outside any tab)'));
// A fleet the user can rename: one with a tab of its own (not the overlord's,
// not agents outside any tab, and not a suspended fleet, whose tab is closed).
export const canRename = (fleet) => Boolean(fleet?.id && !fleet.overlord && !fleet.suspended);
export const shortFolder = (f) => (f ? f.replace(/^\/Users\/[^/]+\/repos\//, '~/repos/') : '');
export const kindOf = (a) => (a.app === 'codex' ? 'Codex' : a.app === 'claude-code' ? 'Claude' : (a.app || 'program'));
export const isStuck = (a) => a.state === 'blocked' || a.state === 'error';
// The workers in a fleet blocked on a prompt, such as an approval. They wait on
// the user as a blocked lead does, though their lead shows as done meanwhile.
export const blockedWorkers = (fleet) => (fleet.worker_rows ?? []).filter((a) => a.state === 'blocked');
// Older event producers cleared snooze_ended when Herdr marked an answer seen.
export const backFromSnooze = (agent) => Boolean(agent.snooze_ended ||
  (agent.wake_id != null && agent.woke_turn != null && agent.woke_turn === agent.turn));
export const isNew = (agent, wake) => backFromSnooze(agent) ? Boolean(wake) : agent.unseen;

const pad = (n) => String(n).padStart(2, '0');
export const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localMinute = (d) => `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

// 9 AM, so many days from today, as the server's "YYYY-MM-DD HH:MM".
export function nineAm(daysAhead) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return `${localDay(d)} 09:00`;
}
export const daysToMonday = () => ((8 - new Date().getDay()) % 7) || 7;

// POST to the board; throws with the board's own message when it refuses.
// What the top bar says while each request is out.
const DOING = {
  '/api/seen': 'Marking read',
  '/api/unneeded': 'Saving your mark',
  '/api/new-task': 'Starting the fleet',
  '/api/snooze': 'Snoozing',
  '/api/wake': 'Waking',
  '/api/place': 'Moving',
  '/api/urgent': 'Changing the urgent mark',
  '/api/rename': 'Renaming',
  '/api/message': 'Sending',
  '/api/close': 'Closing',
  '/api/resume': 'Resuming',
  '/api/reopen': 'Reopening',
  '/api/forget': 'Forgetting',
  '/api/effort': 'Changing effort',
  '/api/answer': 'Answering',
  '/api/job': 'Updating the job',
  '/api/trigger': 'Working on the trigger',
};

// Send the board a request. The top bar spins while it's out. A request sent
// in the background, its card already gone, reports a failure in the bar.
export function post(path, body, { keepalive = false, background = false } = {}) {
  const label = DOING[path] ?? 'Working';
  return track(label, async () => {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      keepalive,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `The board said ${response.status}.`);
    return result;
  }, { background });
}

// Save a file in the folder of the agent at `address` (the overlord's without
// one). Gives { path, name, bytes }: the name it got, -2 and so on if taken.
export function uploadFile(address, file) {
  return sendFile(`/api/upload?${new URLSearchParams({ name: file.name, ...(address ? { address } : {}) })}`, file);
}

function sendFile(url, file) {
  return track('Uploading', async () => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `The board said ${response.status}.`);
    return result;
  });
}

// Attach a file to the New fleet form: the board holds it until the fleet
// starts. Gives { id, name, bytes }.
export const holdFile = (file) => sendFile(`/api/new-task-file?${new URLSearchParams({ name: file.name })}`, file);

// Save text in a private file in the folder of the agent at `address` (the
// overlord's without one), for it to read. Gives { path }.
export function saveSecureText(address, text, label) {
  return track('Saving secure text', async () => {
    const query = new URLSearchParams({ label, ...(address ? { address } : {}) });
    const response = await fetch(`/api/secure-text?${query}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: new Blob([text]),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `The board said ${response.status}.`);
    return result;
  });
}

// Claude and Codex take messages from the page; a plain program, such as a
// shell, would run them, so it gets none.
export const isAgent = (a) => a.app === 'claude-code' || a.app === 'codex';
