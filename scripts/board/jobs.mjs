// Scheduled jobs: a message the board sends to one conversation again and
// again, at the times the user chose. Each job has one conversation, which
// started in one of three ways:
//
//   new     a new agent in a folder of its own (a daily check)
//   branch  a copy of another agent's conversation, made once, when the job is
//           created (watching a release from the chat that released it)
//   same    an agent's own conversation, which the job only writes to
//
// Between runs the board closes a job's own conversation (new or branch) and
// opens it again for the next one, so each run knows what the earlier ones
// found. The agent says how a run went with `overlord.sh job report`.
//
// Each job is a file in ~/.local/share/robot-overlord/jobs. This module reads
// and writes them, works out when they run, and says what the agent is told;
// jobrun.mjs runs them. Times are the Mac's local time.
//
// Run directly, for overlord.sh: see usage() at the end.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { slug } from './newtask.mjs';
import { hcCommand, loadConfig } from './config.mjs';
import { closedDir, noteLead, saveClosed } from './closed.mjs';
import { claudeArgs, openElsewhere, yoloArgs } from './suspend.mjs';
import { ABOUT_RUN } from './transcript.mjs';

export const jobsDir = () => process.env.OVERLORD_JOBS_DIR
  || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'robot-overlord', 'jobs');

// --- When a job runs -------------------------------------------------------

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const NAMED_DAYS = { daily: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], weekends: [0, 6] };
const MIN_EVERY = 5;
const MAX_EVERY = 12 * 60;
const HOW = 'Say when it repeats, like "weekdays at 09:00", "mon,thu at 9am,2pm", "daily every 2h 08:00-18:00" or "biweekly from 2027-01-08 at 09:00" (every other week).';

// "09:00", "9am" or "2:30pm" as minutes into the day.
function minuteOf(text) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([ap]m)?$/.exec(text.trim());
  if (!m || (!m[2] && !m[3])) throw new Error(`"${text.trim()}" isn't a time like 09:00 or 9am.`);
  const hour = m[3] ? (Number(m[1]) % 12) + (m[3] === 'pm' ? 12 : 0) : Number(m[1]);
  const minute = Number(m[2] ?? 0);
  if (hour > 23 || minute > 59 || (m[3] && (Number(m[1]) < 1 || Number(m[1]) > 12))) throw new Error(`"${text.trim()}" isn't a time of day.`);
  return hour * 60 + minute;
}

// A biweekly schedule's first day as [year, month, day], the month from 0.
function firstDay(text) {
  const [year, month, date] = text.split('-').map(Number);
  const day = new Date(year, month - 1, date);
  if (day.getMonth() !== month - 1 || day.getDate() !== date) throw new Error(`"${text}" isn't a date.`);
  return [year, month - 1, date];
}

// A schedule as the user, the page and the overlord write it: the days
// ("daily", "weekdays", "weekends" or "mon,wed,fri"; every day if left out; or
// "biweekly from 2027-01-08": that day and every other week after it),
// then "at <times>" or "every <n>m|h", the latter optionally between two times.
// Gives { days, slots }: the days of the week it runs on and the minutes of
// those days, in order. `from` is a biweekly one's first day, as [year, month,
// day], else null. `every` is kept to describe it.
export function parseRepeat(text) {
  const said = String(text ?? '').trim().toLowerCase().replace(/\s*,\s*/g, ',').replace(/\s+/g, ' ');
  const m = /^(?:([a-z,]+)(?: from (\d{4}-\d{2}-\d{2}))? )?(?:at (.+)|every (\d+) ?(m|h)(?: (.+?) ?- ?(.+))?)$/.exec(said);
  if (!m) throw new Error(HOW);
  const biweekly = m[1] === 'biweekly';
  if (biweekly !== Boolean(m[2])) throw new Error(HOW);
  const from = biweekly ? firstDay(m[2]) : null;
  const days = from ? [new Date(...from).getDay()] : m[1] ? NAMED_DAYS[m[1]] ?? m[1].split(',').map((d) => DAYS.indexOf(d.slice(0, 3))) : NAMED_DAYS.daily;
  if (days.includes(-1)) throw new Error(HOW);
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (m[3]) return { days: sorted, from, slots: [...new Set(m[3].split(',').map(minuteOf))].sort((a, b) => a - b), every: null };
  const every = Number(m[4]) * (m[5] === 'h' ? 60 : 1);
  if (every < MIN_EVERY || every > MAX_EVERY) throw new Error('It can repeat every 5 minutes to every 12 hours. For less often, give the times: "daily at 09:00".');
  const start = m[6] ? minuteOf(m[6]) : 0;
  const to = m[7] ? minuteOf(m[7]) : 24 * 60 - 1;
  if (to < start) throw new Error('The end of its hours comes before their start.');
  const slots = [];
  for (let at = start; at <= to; at += every) slots.push(at);
  return { days: sorted, from, slots, every, window: m[6] ? [start, to] : null };
}

// A schedule written one way, however it was typed, as the page's form reads
// it: "weekdays at 09:00,14:30" or "mon,thu every 2h 08:00-18:00".
export function tidyRepeat(text) {
  const { days, from, slots, every, window } = parseRepeat(text);
  const time = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  const on = from ? `biweekly from ${from[0]}-${String(from[1] + 1).padStart(2, '0')}-${String(from[2]).padStart(2, '0')}` : Object.keys(NAMED_DAYS).find((name) => NAMED_DAYS[name].join() === days.join()) ?? days.map((d) => DAYS[d]).join(',');
  if (!every) return `${on} at ${slots.map(time).join(',')}`;
  return `${on} every ${every % 60 ? `${every}m` : `${every / 60}h`}${window ? ` ${window.map(time).join('-')}` : ''}`;
}

// The first time after `after` (ms) that a schedule comes round.
export function nextRun(repeat, after) {
  const { days, from, slots } = parseRepeat(repeat);
  const day = new Date(from ? Math.max(after, new Date(...from).getTime()) : after);
  for (let ahead = 0; ahead <= (from ? 14 : 7); ahead++) {
    const date = new Date(day.getFullYear(), day.getMonth(), day.getDate() + ahead);
    if (!days.includes(date.getDay())) continue;
    // Counted in UTC, where every day has 24 hours.
    if (from && (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(...from)) / 86_400_000 % 14) continue;
    for (const slot of slots) {
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, slot).getTime();
      if (at > after) return at;
    }
  }
  return null;
}

const clock = (minute) => {
  const hour = Math.floor(minute / 60);
  return `${hour % 12 || 12}${minute % 60 ? `:${String(minute % 60).padStart(2, '0')}` : ''} ${hour < 12 ? 'AM' : 'PM'}`;
};
const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

// A schedule in words: "weekdays at 9 AM", "every day, every 2 hours from 8 AM to 6 PM".
export function describeRepeat(text) {
  const { days, from, slots, every, window } = parseRepeat(text);
  const same = (name) => NAMED_DAYS[name].join() === days.join();
  const on = same('daily') ? 'every day' : same('weekdays') ? 'weekdays' : same('weekends') ? 'weekends' : `${from ? 'every other ' : ''}${listed(days.map((d) => `${DAYS[d][0].toUpperCase()}${DAYS[d].slice(1)}`))}`;
  if (!every) return `${on} at ${listed(slots.map(clock))}`;
  const span = every % 60 ? `${every} minutes` : every === 60 ? 'hour' : `${every / 60} hours`;
  return `${on}, every ${span}${window ? ` from ${clock(window[0])} to ${clock(window[1])}` : ''}`;
}

// The end (ms) of a job's last day, YYYY-MM-DD; null for a job with none.
export function endOf(until) {
  if (!until) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(until);
  if (!m) throw new Error(`"${until}" isn't a date like 2026-12-31.`);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1).getTime() - 1;
}

// When a job next runs after `after`, or null when its last day comes first.
export function nextOf({ repeat, until }, after) {
  const next = nextRun(repeat, after);
  const end = endOf(until);
  return next == null || (end != null && next > end) ? null : next;
}

// --- The records -----------------------------------------------------------

const ID = /^job-[a-z0-9]+$/;
const fileOf = (dir, id) => {
  if (!ID.test(String(id))) throw new Error(`not a job's id: ${id}`);
  return path.join(dir, `${id}.json`);
};

let writes = 0;
export async function saveJob(dir, job) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = fileOf(dir, job.id);
  const temporary = `${file}.${process.pid}-${++writes}.tmp`;
  await writeFile(temporary, `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, file);
  return job;
}

export async function readJob(dir, id) {
  return readFile(fileOf(dir, id), 'utf8').then(JSON.parse, () => null);
}

// Every job, the oldest first.
export async function listJobs(dir) {
  const names = (await readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json'));
  const jobs = await Promise.all(names.map((n) => readFile(path.join(dir, n), 'utf8').then(JSON.parse, () => null)));
  return jobs.filter(Boolean).sort((a, b) => a.created_at - b.created_at);
}

export async function findJob(dir, key) {
  return (await listJobs(dir)).find((job) => job.id === key || job.name === key) ?? null;
}

// Change a job: `change` gets it as it is now and returns the fields to
// replace (chat's are merged into it), or null to leave it. The board, the
// page and an agent's report may all change one, so each change starts from
// the file. Gives the job as it stands, or null if it's gone.
export async function updateJob(dir, id, change) {
  const job = await readJob(dir, id);
  if (!job) return null;
  const changed = change(job);
  if (!changed) return job;
  const next = { ...job, ...changed, ...(changed.chat ? { chat: { ...job.chat, ...changed.chat } } : {}) };
  return JSON.stringify(next) === JSON.stringify(job) ? job : saveJob(dir, next);
}

// Whether a conversation belongs to the job, which closes it between runs.
export const ownsChat = (job) => job.chat.how !== 'same';

// Delete a job. Its own conversation, if it has run and is closed now, goes to
// Recently closed (`closed`), so it can still be reopened.
export async function deleteJob(dir, id, closed = closedDir()) {
  const job = await readJob(dir, id);
  if (!job) return;
  await rm(fileOf(dir, id), { force: true });
  const { lead, open } = job.chat;
  if (ownsChat(job) && lead && !open && job.runs.length) {
    const { transcript, ...kept } = lead;
    await saveClosed(closed, { id, name: job.name, priority: job.priority, leads: [{ ...kept, address: kept.address ?? id }] });
  }
}

// --- What the user may ask -------------------------------------------------

const MAX_MESSAGE = 50_000;
const word = (value) => (typeof value === 'string' ? value.trim() : '');

// The parts of a job its form sets, checked. Throws with a message for the form.
export function jobFields(body, now = Date.now()) {
  const name = word(body.name).replace(/\s+/g, ' ');
  if (!name) throw new Error('Give it a name: a few words.');
  if (name.length > 60) throw new Error('Keep the name to a few words.');
  if (name.startsWith('...')) throw new Error('A name can\'t start with "...": that marks a snoozed fleet.');
  const message = word(body.message);
  if (!message) throw new Error('Write what it should do each time.');
  if (message.length > MAX_MESSAGE) throw new Error("That's over 50,000 characters: save it to a file and give the agent the file's path instead.");
  const repeat = tidyRepeat(body.repeat);
  const until = word(body.until) || null;
  if (until && endOf(until) < now) throw new Error('Its last day has passed.');
  if (nextOf({ repeat, until }, now) == null) throw new Error("It wouldn't run before its last day.");
  const tell = body.tell ?? 'always';
  if (!['always', 'changes'].includes(tell)) throw new Error('Choose when it should tell you.');
  return { name, message, repeat, until, tell };
}

// A new job from the form. `chat` says where its conversation starts:
// { how: 'new', app, cwd, name } or { how: 'branch' | 'same', lead, from },
// with lead as closed.mjs's noteLead gives it, and for 'same' the address
// and tab it's open in.
export function newJob(body, chat, { now = Date.now(), priority = 1 } = {}) {
  const fields = jobFields(body, now);
  const lead = chat.lead ?? null;
  if (chat.how === 'branch' && lead?.app !== 'claude-code') throw new Error('Only a Claude chat can be branched. Use its own chat, or start a new one.');
  const base = { how: chat.how, app: lead?.app ?? chat.app, cwd: lead?.cwd ?? chat.cwd, name: chat.name ?? null, lead: null, from: null, open: null, close: null, prepare: null };
  const start = {
    new: () => base,
    // The copy is made by the board (jobrun.mjs), which then notes it as lead.
    branch: () => ({ ...base, from: { name: chat.from, lead }, prepare: 'todo' }),
    same: () => ({ ...base, lead, open: chat.open ?? null }),
  }[chat.how];
  if (!start) throw new Error('Choose which chat it runs in.');
  return {
    version: 1,
    id: `job-${randomBytes(5).toString('hex')}`,
    ...fields,
    state: 'on',
    created_at: now,
    priority,
    next: nextOf(fields, now),
    run_now: false,
    chat: start(),
    run: null,
    runs: [],
    skipped: null,
    waiting: null,
    tries: 0,
  };
}

// What each button, or overlord.sh, may do to a job: the fields that change.
// The user has seen that the last run failed: the Triggers button stops
// counting it. An email trigger's failures work the same way.
export function dismiss({ runs: [last, ...earlier] }) {
  return last?.result === 'failed' && !last.dismissed ? { runs: [{ ...last, dismissed: true }, ...earlier] } : null;
}

export const CHANGES = {
  edit: (job, body, now) => {
    const fields = jobFields({ ...job, ...body }, now);
    const moved = fields.repeat !== job.repeat || fields.until !== job.until;
    return { ...fields, ...(moved && job.state === 'on' ? { next: nextOf(fields, now) } : {}) };
  },
  pause: (job) => (job.state === 'on' ? { state: 'paused', next: null, run_now: false, waiting: null, tries: 0 } : null),
  // Turn a paused or finished job on again, from its next time.
  resume: (job, _body, now) => {
    if (job.state === 'on') return null;
    const next = nextOf(job, now);
    if (next == null) throw new Error('Its last day has passed: edit that first.');
    return { state: 'on', next };
  },
  run: (job) => {
    if (job.run) throw new Error("It's running now.");
    return { run_now: true };
  },
  dismiss,
};

// The agent's word on a run: quiet (nothing the user needs to know), news, or
// done (the job has met its goal, so it ends).
export const RESULTS = ['quiet', 'news', 'done'];
export function reportOn(job, result, text) {
  if (!RESULTS.includes(result)) throw new Error(`a run's result is one of ${RESULTS.join(', ')}`);
  if (!word(text)) throw new Error('say in one line how the run went');
  if (!job.run) throw new Error(`"${job.name}" has no run under way, so there is nothing to report`);
  return { run: { ...job.run, report: { result, text: word(text).replace(/\s+/g, ' ').slice(0, 300) } } };
}

// --- What the agent is told --------------------------------------------------

// Where the board's code is kept: the stable board runs from a copy.
const scripts = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export function reportCommand() {
  const quote = (value) => `'${value.replaceAll("'", "'\"'\"'")}'`;
  const script = path.join(realpathSync(process.env.OVERLORD_SOURCE || scripts), 'overlord.sh');
  const dir = process.env.OVERLORD_JOBS_DIR ? `OVERLORD_JOBS_DIR=${quote(process.env.OVERLORD_JOBS_DIR)} ` : '';
  return `${dir}bash ${quote(script)} job report`;
}

const at = (ms) => new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// The message for one run: the user's words, then how a run works.
export function runMessage(job, { report = reportCommand(), next = job.next } = {}) {
  const branch = job.chat.how === 'branch'
    ? `\n- This chat is a branch of "${job.chat.from.name}", made for this job. That chat carries on without you: don't continue its work, only do what's asked above.`
    : '';
  const then = next == null
    ? 'This is its last run: say where things stand overall.'
    : `The next run is ${at(next)}, here in this chat: don't set timers or wait for a later check yourself.`;
  return `[Scheduled run: ${job.name}]

${job.message}

${ABOUT_RUN}
I scheduled this message (${describeRepeat(job.repeat)}) and the Overlord Board sent it, so I may not be watching. Earlier runs, if any, are above in this chat.${branch}
- Change only what the message above says you may. If anything else needs changing or my approval, don't do it: say what you need in your reply, and report "news".
- ${then}
- Before your final reply, report how the run went, with one line for the job's history:
  ${report} ${job.id} <quiet|news|done> "<one line>"
  quiet: nothing I need to know. news: something changed or needs me, or you couldn't check something. done: only when the message above says when the job is finished, and it is; the job then ends.
- Then give me your reply: lead with what's new since the last run.`;
}

// How to start the agent for a job whose conversation is closed, as
// reopen_record in overlord.sh takes it: { name, priority, leads: [lead] }.
// With `message`, the agent starts on it at once.
export function launchRecord(job, message = null, agentShell = '') {
  const { how, app, cwd, name, lead, from } = job.chat;
  const said = message ? [message] : [];
  let argv;
  if (lead) argv = [...yoloArgs(lead.argv), ...said];
  else if (how === 'branch') {
    // The copy couldn't be made ahead of time: branch as it starts.
    const [claude, resume, session, ...options] = yoloArgs(from.lead.argv);
    argv = [claude, resume, session, '--fork-session', ...options, ...said];
  } else if (app === 'codex') {
    // Titled as overlord.sh spawn does.
    argv = ['sh', '-c', 'printf "\\033]0;%s\\007" "$0"; exec "$@"', name, 'codex', '--no-daemon', '--dangerously-bypass-approvals-and-sandbox', '-c', 'tui.terminal_title=[]', ...said];
  } else argv = ['claude', '--name', name, '--dangerously-skip-permissions', ...said];
  // The shell wrapper launches this with env, so a variable can go first.
  if (app === 'claude-code' && agentShell && existsSync(agentShell)) argv = [`CLAUDE_CODE_SHELL=${agentShell}`, ...argv];
  return { name: job.name, priority: job.priority, leads: [{ address: lead?.address ?? job.id, app, name: lead?.name ?? name, cwd: lead?.cwd ?? cwd, unseen: false, urgent: lead?.urgent === true, argv }] };
}

// The conversation a branch became, once copied to `session`.
export const branchedLead = (job, session) => {
  const { lead } = job.chat.from;
  const option = (flag) => { const i = lead.argv.indexOf(flag); return i < 0 ? null : lead.argv[i + 1]; };
  return { address: null, app: lead.app, name: job.chat.name, cwd: lead.cwd, unseen: false, session, argv: claudeArgs(session, { permissionMode: 'bypassPermissions', effort: option('--effort'), model: option('--model') }) };
};

// What the page gets of a job.
const SHOWN_RUNS = 20;
export function publicJob(job) {
  const { id, name, message, repeat, until, tell, state, next, priority, skipped, waiting, created_at } = job;
  return {
    id, name, message, repeat, until, tell, state, next, priority, skipped, waiting, created_at,
    when: describeRepeat(repeat),
    due: job.run_now,
    running: job.run ? { at: job.run.at } : null,
    runs: job.runs.slice(0, SHOWN_RUNS),
    chat: { how: job.chat.how, app: job.chat.app, cwd: job.chat.cwd, from: job.chat.from?.name ?? null, branching: Boolean(job.chat.prepare), started: Boolean(job.chat.lead), address: job.chat.open?.address ?? null },
  };
}

// The board's fleets with the jobs whose conversation each has open, for the
// page. While a run is under way, and after one with nothing for the user,
// its agent isn't new for them, whatever Herdr says (`scheduled`).
export function markJobs(fleets, jobs) {
  // A chat just closed (`was`) shows until the board looks again.
  const at = (job) => job.chat.open?.address ?? job.chat.was;
  return fleets.map((fleet) => {
    const here = jobs.filter((job) => fleet.agents.some((a) => a.address === at(job)));
    if (!here.length) return fleet;
    return {
      ...fleet,
      jobs: here.map((job) => ({ id: job.id, name: job.name, when: describeRepeat(job.repeat), state: job.state, own: ownsChat(job) })),
      agents: fleet.agents.map((agent) => {
        const mine = here.filter((job) => at(job) === agent.address);
        if (mine.some((job) => job.run || job.chat.close || !job.chat.open)) return { ...agent, unseen: false, scheduled: 'running' };
        return mine.some((job) => job.chat.quiet_turn === agent.turn) ? { ...agent, scheduled: 'quiet' } : agent;
      }),
    };
  });
}

// The folder and agent name for a job that starts a new conversation.
export function newChat({ name, agent }, { repos, today, used = new Set(), occupied = (folder) => used.has(folder) }) {
  const base = path.join(repos, 'adhoc', `${today}-${slug(name) || 'job'}`);
  let cwd = base;
  for (let n = 2; occupied(cwd); n++) cwd = `${base}-${n}`;
  return { how: 'new', app: agent === 'codex' ? 'codex' : 'claude-code', cwd, name: slug(name, 29) || 'job' };
}

// --- For overlord.sh ---------------------------------------------------------

function usage() {
  console.error(`usage: overlord.sh job list
       overlord.sh job add --name <name> --repeat <when> --message <text> [--chat new|branch|same] [--from <terminal>]
                           [--tell always|changes] [--until <YYYY-MM-DD>] [--at <priority>] [--kind claude|codex] [--cwd <dir>]
       overlord.sh job edit <id or name> [--name …] [--repeat …] [--message …] [--tell …] [--until <date or "">]
       overlord.sh job pause|resume|run|delete|open <id or name>
       overlord.sh job dismiss <id or name>     its last run failed, and the user knows
       overlord.sh job report <id or name> quiet|news|done "<one line>"     for the agent running it
<when> is like "weekdays at 09:00", "mon,thu at 9am,2pm", "daily every 2h 08:00-18:00" or "biweekly from 2027-01-08 at 09:00" (every other week).`);
  process.exit(2);
}

const FLAGS = new Set(['name', 'repeat', 'message', 'chat', 'from', 'tell', 'until', 'at', 'kind', 'cwd']);
function flags(args) {
  const given = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i].startsWith('--') ? args[i].slice(2) : null;
    if (!FLAGS.has(flag) || args[i + 1] === undefined) usage();
    given[flag] = args[i + 1];
  }
  return given;
}

const hcGet = (terminal) => new Promise((resolve, reject) => {
  execFile(hcCommand(), ['get', terminal, '--json'], (error, stdout) => (error ? reject(new Error(`no live terminal ${terminal}`)) : resolve(JSON.parse(stdout))));
});

async function add(dir, given) {
  const how = given.chat ?? (given.from ? 'branch' : 'new');
  const priority = given.at === undefined ? 1 : Number(given.at);
  if (!Number.isInteger(priority) || priority < 1) throw new Error('--at takes a priority from 1');
  let chat;
  if (how === 'new') {
    const { repos } = loadConfig();
    const day = new Date();
    const today = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    chat = newChat({ name: given.name ?? '', agent: given.kind }, { repos, today, occupied: existsSync });
    if (given.cwd) chat.cwd = realpathSync(given.cwd);
  } else {
    if (!given.from) throw new Error(`--chat ${how} needs --from <terminal>: the agent whose chat it is`);
    const facts = await hcGet(given.from);
    const lead = await noteLead(facts);
    chat = { how, lead, from: facts.name ?? facts.address, name: slug(given.name ?? '', 29) || 'job', open: how === 'same' ? { address: facts.address, tab: null, at: Date.now() } : null };
  }
  const job = newJob({ tell: how === 'new' ? 'always' : 'changes', ...given }, chat, { priority });
  if (how === 'new') await mkdir(chat.cwd, { recursive: true });
  return saveJob(dir, job);
}

const brief = (job) => ({ id: job.id, name: job.name, when: describeRepeat(job.repeat), state: job.state, next: job.next && at(job.next), chat: job.chat.how, open: job.chat.open?.address ?? null, running: Boolean(job.run), last: job.runs[0] ? { at: at(job.runs[0].at), result: job.runs[0].result, text: job.runs[0].text } : null });

// Compare resolved paths so this command also works through symlinks.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [command, key, ...rest] = process.argv.slice(2);
  const dir = jobsDir();
  const named = async () => {
    const job = key && await findJob(dir, key);
    if (!job) throw Object.assign(new Error(`no scheduled job ${key ?? ''}`), { exitCode: 3 });
    return job;
  };
  try {
    if (command === 'list') {
      for (const job of await listJobs(dir)) console.log(JSON.stringify(brief(job)));
    } else if (command === 'add') {
      console.log(JSON.stringify(brief(await add(dir, flags(process.argv.slice(3))))));
    } else if (CHANGES[command]) {
      const { id } = await named();
      const given = command === 'edit' ? flags(rest) : {};
      console.log(JSON.stringify(brief(await updateJob(dir, id, (job) => CHANGES[command](job, given, Date.now())))));
    } else if (command === 'report' && rest.length === 2) {
      const { id } = await named();
      await updateJob(dir, id, (job) => reportOn(job, rest[0], rest[1]));
      console.log('noted');
    } else if (command === 'launch') {
      // For overlord.sh job open: how to start its agent; with --run, on its run's message.
      const job = await named();
      const run = rest[0] === '--run';
      if (!run && !job.chat.lead) throw new Error("it hasn't run yet, so it has no chat to open");
      // Two agents writing one conversation would garble it.
      const [open] = job.chat.lead ? await openElsewhere(path.join(os.homedir(), '.claude'), { leads: [job.chat.lead] }) : [];
      if (open) throw Object.assign(new Error(`its chat is open in a running agent (pid ${open.pid})`), { exitCode: 4 });
      const { agentShell } = loadConfig();
      console.log(JSON.stringify(launchRecord(job, run ? runMessage(job) : null, agentShell)));
    } else if (command === 'delete') {
      const { id, name } = await named();
      await deleteJob(dir, id);
      console.log(JSON.stringify({ deleted: name }));
    } else usage();
  } catch (error) {
    console.error(error.message);
    process.exit(error.exitCode ?? 1);
  }
}
