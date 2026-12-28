#!/usr/bin/env node
// The Overlord Board: a live page of the user's fleets. Each Herdr tab is a
// fleet: its lead agents and the workers they started.
//
// Usage: node server.mjs --port <port> [--dev]
//
// It reads herdr-core through `overlord.sh roster --json` and each agent's
// screen, follows `hc events` for agent and tab changes, and pushes every new
// roster to open pages over server-sent events. The page can snooze and wake
// fleets and send the overlord a message (actions.mjs says what it may ask).
//
// The stable board (no --dev) serves the page built into web/dist and wakes
// snoozed fleets when their time comes. The dev board serves web/ through
// Vite, so saved changes to the page show up in place, and leaves waking and
// running scheduled jobs and email triggers to the stable board.
import http from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { existsSync, watch } from 'node:fs';
import { mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { latestMessage } from './screen.mjs';
import { answerSteps, promptOn, promptSignature } from './prompt.mjs';
import { permissionChoice, permissionPrompt } from './permissions.mjs';
import { answersFrom, fromHook, giveAnswers, makeQuestionsDir, pendingQuestion, promptOf, questionsDir } from './questions.mjs';
import { saveUpload, uploadName } from './upload.mjs';
import { dropHeld, heldDir, heldFiles, holdFile, placeHeld, sweepHeld, withFiles } from './held.mjs';
import { ownerName, saveSecure, secureRecordsDir, sweepSecure } from './secure.mjs';
import { readSnooze } from './snooze.mjs';
import { listSuspended, suspendedDir } from './suspend.mjs';
import { closedDir, closedSince, finalLead, listClosed, noteFleets, noteLead, readWatch, removeClosed, reopened, saveClosed, watchFile, writeWatch } from './closed.mjs';
import { claudeReplies, claudeTurnEnded, contextTokens, historyOf, readTail, sessionOf, transcriptLinks } from './transcript.mjs';
import { codexConversation, codexLinks, codexReplies, codexSessionFile } from './codex.mjs';
import { effortOf, lockedEffort, startedAt, typeUnnoticed } from './effort.mjs';
import { linksIn, localPath, pictureIn, picturesIn, rememberLinks, servable } from './artifacts.mjs';
import { watchDocument, watchFileChanges } from './filewatch.mjs';
import { actionArgs, closeArgs, closeItems, confirmClose, effortArgs, fromBoardPage, jobChat, messageArgs, seenArgs } from './actions.mjs';
import { slug, taskPlan } from './newtask.mjs';
import { agentRole, hcCommand, loadConfig, pageConfig } from './config.mjs';
import { CHANGES, deleteJob, describeRepeat, jobFields, jobsDir, listJobs, markJobs, newChat, newJob, nextOf, ownsChat, publicJob, saveJob, updateJob } from './jobs.mjs';
import { jobRunner } from './jobrun.mjs';
import { askedFor, CHANGES as TRIGGER_CHANGES, deleteTrigger, listTriggers, matchFields, newTrigger, publicTrigger, readMailState, requestFor, saveTrigger, titleOf, triggersDir, updateTrigger } from './triggers.mjs';
import { triggerRunner } from './triggerrun.mjs';
import { containing, emailsSince, recentMatches, withoutJunk } from './mail.mjs';
import { saveUnneeded, unneededFile, unneededRecord } from './unneeded.mjs';
import { commandOf, factsOf, standings } from './standing.mjs';
import { hiddenFile, isHidden, judgeable, needlessJudge, replyId, saveHidden, unreadReplies } from './needless.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const scripts = path.join(here, '..');
const overlord = path.join(scripts, 'overlord.sh');
// Where the board's own code is kept, for agents that change it: the stable
// board runs from a copy, so overlord.sh says where it came from.
const source = process.env.OVERLORD_SOURCE || scripts;
const web = path.join(here, 'web');
const built = path.join(web, 'dist');
const hc = hcCommand();
let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
const settings = pageConfig(config);
const dev = process.argv.includes('--dev');
const portArg = process.argv.indexOf('--port');
const port = Number(portArg >= 0 ? process.argv[portArg + 1] : config.ports[dev ? 'dev' : 'stable']);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('usage: node server.mjs --port <port> [--dev]');
  process.exit(2);
}
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

const REFRESH_DEBOUNCE_MS = 1500;
const SAFETY_REFRESH_MS = 60_000;
const WAKE_CHECK_MS = 30_000;
const KEEPALIVE_MS = 25_000;
// A request's body: room for the longest message the page may send, escaped as JSON.
const MAX_BODY = 1_048_576;
const KEEP_MESSAGES = 20;
// The page lists what the user sent under the box, a long paste shortened.
const SHOWN_SENT = 300;
const SCREEN_LINES = 300;
// hc send waits up to a minute for a draft the user is still typing.
const SEND_TIMEOUT_MS = 75_000;
// Enough of a transcript's end to hold its last reply and any /effort after it.
const EFFORT_TAIL_BYTES = 1024 * 1024;
// Closing a fleet waits up to 15 s for Herdr to close its tab.
const CLOSE_TIMEOUT_MS = 90_000;
const SLOW_ACTION_MS = 90_000;
const BOOT = `${process.pid}-${Date.now()}`;

function run(file, args, env = process.env, timeout = 30_000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { env, timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(new Error(`${path.basename(file)} ${args[0]}: ${stderr.trim() || error.message}`), { stderr: stderr.trim(), code: error.code }));
      else resolve(stdout);
    });
  });
}

// The overlord labels its own terminal, so the board numbers tabs as it does.
async function overlordAddress() {
  const { terminals } = JSON.parse(await run(hc, ['ls', '--json', '--label', 'overlord=self']));
  return terminals.length ? terminals[terminals.length - 1].address : null;
}

// The session file of a Codex agent on this Mac, from its process: Codex
// names no session per process, so it's the file the process holds open, or
// the one its folder and start time point to. Null if neither says.
async function codexFileOf(address, foreground = null) {
  const fg = foreground ?? await run(hc, ['get', address, '--json']).then((out) => JSON.parse(out).foreground ?? {}, () => ({}));
  const pid = /^\d+$/.test(String(fg.pid ?? '')) ? String(fg.pid) : null;
  if (!pid) return null;
  const started = Date.parse((await run('ps', ['-o', 'lstart=', '-p', pid]).catch(() => '')).trim());
  if (!started) return null;
  return codexSessionFile({ pid, cwd: fg.cwd, startedAt: started, argv: fg.argv ?? [] }).catch(() => null);
}

// A Claude agent's process, and what it's blocked on when hc knows:
// "question" or "permission".
async function claudeNow(address) {
  const { foreground, status } = await run(hc, ['get', address, '--json']).then(JSON.parse, () => ({}));
  return { pid: foreground?.pid ?? null, kind: status?.kind ?? null };
}

// What an agent last said, read again only when its turn or state changes:
// latest, its latest message (what it's doing, while it works), and reply,
// the reply it finished its last turn with ({ text, at }), which stays while
// it works on something new, so a question it asked stays in view; and
// prompt, the choices a blocked agent waits on, which the page can answer: a
// question a Claude agent asks or its permission prompt as its hook gave it
// (questions.mjs, permissions.mjs), and any other prompt read off its screen.
const replyCache = new Map();
// What led up to each Claude agent's last reply (leadUp in transcript.mjs).
const leadUps = new Map();
// What each Claude agent is on now (underWay in transcript.mjs), read again
// every few minutes of a long turn.
const underWays = new Map();
const WORKING_REREAD_MS = 300_000;
// Counts the changes in questionsDir(), so a blocked agent is read again.
let questionChanges = 0;
const BLOCKED_REREAD_MS = 2000;
// The last finished reply of agents with no transcript to read, such as Codex.
const lastReplies = new Map();
// The links in each agent's replies, newest first, and the conversation
// they're from: { links: [{ label, href, at }], conversation, app }. The board
// reads only the end of a conversation, so it keeps the links it saw before
// as well, for as long as that conversation lasts (rememberLinks): a file an
// agent linked long ago still opens. After the board restarts it has only the
// end, so asked for a file no one linked there, it looks through the whole
// conversation, once (recallLinks).
const linksOf = new Map();
const linked = (address) => linksOf.get(address)?.links ?? [];
// The conversations looked through already: their files, each with its search.
const recalled = new Map();
async function recallLinks(address) {
  const known = linksOf.get(address);
  const file = known?.conversation;
  if (!file) return;
  if (!recalled.has(file)) {
    const search = known.app === 'codex' ? readFile(file, 'utf8').then(codexLinks) : transcriptLinks(file);
    recalled.set(file, search.then((links) => {
      const now = linksOf.get(address);
      if (now?.conversation === file) linksOf.set(address, rememberLinks(now, links, file));
    }, () => recalled.delete(file)));
  }
  await recalled.get(file);
}
async function repliesOf(row, overlord = false) {
  if (row.state === 'gone') return { latest: null, reply: null, prompt: null };
  // One turn can block on one prompt after another, and a question in parts
  // moves to its next part without hc saying so: a blocked agent's screen is
  // read again every few seconds.
  const key = `${row.address}|${row.turn}|${row.state}|${row.state === 'working' ? Math.floor(Date.now() / WORKING_REREAD_MS) : ''}${row.state === 'blocked' ? `${row.since_ms}|${row.msg}|${questionChanges}|${Math.floor(Date.now() / BLOCKED_REREAD_MS)}` : ''}`;
  if (!replyCache.has(key)) {
    let latest = null;
    let reply = null;
    let links = null;
    let conversation = null;
    let prompt = null;
    // A Claude agent's replies as the markdown it wrote, from its session on
    // this Mac. A question it's blocked on isn't there until it's answered.
    if (row.app === 'claude-code' && !row.address.includes('/')) {
      const { pid, kind } = await claudeNow(row.address);
      if (pid) {
        let before;
        let doing;
        ({ latest, finished: reply, links, file: conversation, before, now: doing } = await claudeReplies(pid, { sinceUser: overlord }));
        if (doing) underWays.set(row.address, doing);
        if (reply && before) {
          reply = { ...reply, user_at: before.user_at };
          leadUps.set(row.address, before);
        }
      }
      // A permission prompt can come up over a question that still waits.
      const asked = row.state === 'blocked' && pid ? await pendingQuestion(questionsDir(), pid, (q) => Boolean(q.permission) === (kind === 'permission')) : null;
      if (asked) prompt = asked.permission ? permissionPrompt(asked) : promptOf(asked);
    }
    // A Codex agent's replies as the markdown it wrote, from its session file.
    if (row.app === 'codex' && !row.address.includes('/')) {
      const file = await codexFileOf(row.address);
      if (file) {
        conversation = file;
        ({ latest, finished: reply } = codexReplies(await readTail(file).catch(() => '')));
        if (reply) links = linksIn(reply.text).map((link) => ({ ...link, at: reply.at }));
      }
    }
    // Claude Code writes an error it stopped on into the transcript too, in full.
    const errorSaid = row.state === 'error' && /^API Error/.test(latest ?? '');
    if (row.state === 'blocked' || (row.state === 'error' && !errorSaid) || (row.state !== 'working' && latest == null)) {
      const screen = await run(hc, ['read', row.address, '--lines', '0']).catch(() => '');
      latest = latestMessage(screen, row.app, row.state);
      const shown = row.state === 'blocked' && !prompt ? promptOn(screen) : null;
      if (shown) prompt = { ...shown, signature: promptSignature(shown) };
    }
    if (reply == null && (row.state === 'idle' || row.state === 'done') && latest) reply = { text: latest, at: row.since_ms ?? null };
    if (links == null && latest && row.state !== 'working') links = linksIn(latest).map((link) => ({ ...link, at: row.since_ms ?? null }));
    if (links) linksOf.set(row.address, { ...rememberLinks(linksOf.get(row.address), links, conversation), app: row.app });
    if (reply) lastReplies.set(row.address, reply);
    else reply = lastReplies.get(row.address) ?? null;
    for (const old of replyCache.keys()) if (old.startsWith(`${row.address}|`)) replyCache.delete(old);
    replyCache.set(key, { latest, reply, prompt });
  }
  const { latest, reply, prompt } = replyCache.get(key);
  if (row.state === 'working') return { latest: row.msg ? `Working: ${row.msg}` : 'Working', reply, prompt: null };
  return { latest, reply, prompt };
}

// A fleet's files and pages: the files its agents linked in their replies
// that the board may show (newest first), and the claude.ai pages they linked.
const PAGE = /^https:\/\/claude\.ai\/(artifacts?|public)\//;
const MAX_FILES = 30;
async function filesOf(agents) {
  const files = new Map();
  const pages = new Map();
  for (const agent of agents) {
    for (const link of linked(agent.address)) {
      const known = PAGE.test(link.href) ? pages : files;
      const key = PAGE.test(link.href) ? link.href : localPath(link.href, agent.folder);
      if (!key || !agent.folder) continue;
      if (!known.has(key) || (link.at ?? 0) > (known.get(key).at ?? 0)) known.set(key, { ...link, key, from: agent.address, folder: agent.folder });
    }
  }
  const newest = [...files.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, MAX_FILES);
  const shown = new Map();
  for (const f of newest) {
    const file = await servable(f.key, f.folder).catch(() => null);
    if (file && !shown.has(file.path)) {
      shown.set(file.path, { path: f.href, name: path.basename(file.path), rel: path.relative(f.folder, f.key), kind: file.kind, size: file.size, mtime: file.mtime, at: f.at, from: f.from });
    }
  }
  return {
    files: [...shown.values()],
    pages: [...pages.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).map(({ label, href, at, from }) => ({ label, href, at, from })),
  };
}

// overlord.sh runs as the overlord, so it numbers fleets as the overlord does.
async function overlordEnv() {
  const self = await overlordAddress();
  const env = { ...process.env, HC: hc };
  if (!dev) env.OVERLORD_BOARD_RUNNING = '1';
  if (self) env.HC_TERMINAL_ID = self;
  else delete env.HC_TERMINAL_ID;
  return env;
}

// A Claude agent Herdr counts as working may only be running a background
// shell after finishing its turn: then it's waiting on the user, so the board
// shows it as done, with what still runs, and its finished reply.
async function waiting(agent) {
  if (agent.state !== 'working' || agent.app !== 'claude-code' || agent.address.includes('/')) return agent;
  const pid = await run(hc, ['get', agent.address, '--json']).then((out) => JSON.parse(out).foreground?.pid, () => null);
  const ended = pid ? await claudeTurnEnded(pid) : null;
  if (!ended) return agent;
  return { ...agent, state: 'done', since_ms: ended.at ?? agent.since_ms, background: agent.msg || 'something still running' };
}

async function withLatest(row, overlord = false) {
  const agent = await waiting(row);
  return {
    ...agent,
    role: agentRole(agent.folder, config.agentRoles),
    ...(await repliesOf(agent, overlord)),
    // Woken from a snooze, and the user hasn't opened its tab since.
    snooze_ended: agent.woke_turn != null && agent.woke_turn === agent.turn && agent.unseen,
  };
}

// Each tab is a fleet: its lead agents and the workers they started.
async function snapshot() {
  const env = await overlordEnv();
  const roster = JSON.parse(await run('bash', [overlord, 'roster', '--json'], env));
  const now = Date.now();
  const fleets = await Promise.all(roster.tabs.map(async (t) => ({
    id: t.id,
    priority: t.priority,
    name: t.tab,
    overlord: t.overlord,
    snooze: t.overlord ? null : readSnooze(t.tab, now),
    urgent: t.urgent && !t.overlord,
    workers: t.workers,
    worker_rows: await Promise.all((t.worker_rows ?? []).map((row) => withLatest(row))),
    agents: await Promise.all(t.agents.map(async (a) => ({ ...(await withLatest(a, t.overlord)), ...(t.overlord ? { role: 'Overlord' } : {}) }))),
  })));
  for (const fleet of fleets) Object.assign(fleet, await filesOf([...fleet.agents, ...fleet.worker_rows]));
  // A snoozed fleet has no "snooze ended" flag yet.
  for (const fleet of fleets) if (fleet.snooze) for (const a of fleet.agents) a.snooze_ended = false;
  // Fleets closed to resume later: what the page shows of each.
  const suspended = (await listSuspended(suspendedDir())).map(({ leads, ...record }) => ({
    ...record,
    leads: leads.map(({ address, app, name, cwd, session }) => ({ address, app, name, cwd, session })),
  }));
  return {
    generatedAt: now,
    fleets,
    suspended,
    elsewhere: await Promise.all(roster.outside.filter((o) => o.agent).map((row) => withLatest(row))),
    programs: roster.outside.filter((o) => !o.agent),
  };
}

// What reopening each lead of a fleet needs, noted while it runs (closed.mjs).
// A lead is looked up once, and a Claude lead's conversation checked on every
// look: /clear or /resume in its tab moves it to another.
const leadNotes = new Map();
async function leadsOf(fleet) {
  const leads = [];
  for (const agent of fleet.agents) {
    if (!['claude-code', 'codex'].includes(agent.app) || agent.address.includes('/')) continue;
    let known = leadNotes.get(agent.address);
    if (known?.note.app === 'claude-code') {
      const session = await sessionOf(known.pid).catch(() => null);
      if (session?.sessionId !== known.note.session) known = null;
    }
    if (!known) {
      const facts = JSON.parse(await run(hc, ['get', agent.address, '--json']));
      const note = await noteLead(facts).catch(() => null);
      if (!note) continue;
      known = { pid: facts.foreground?.pid, note };
      leadNotes.set(agent.address, known);
    }
    leads.push({ ...known.note, unseen: agent.unseen === true, urgent: agent.urgent === true });
  }
  return leads;
}

// Keep each fleet that closed since the last look, and drop each kept one
// that was reopened some other way. Only the stable board keeps its notes
// between runs, to catch a fleet that closed while it was down; both boards
// keep what closes while they run, once each.
let watched = null;
let watchedText = null;
async function noteClosed(snap) {
  const dir = closedDir();
  const file = dev ? null : watchFile('stable');
  watched ??= file ? await readWatch(file) : {};
  const notes = await noteFleets(snap.fleets, watched, leadsOf);
  const running = new Set([
    ...snap.fleets.flatMap((f) => [...f.agents, ...f.worker_rows].map((a) => a.address)),
    ...snap.elsewhere.map((a) => a.address),
    ...snap.programs.map((p) => p.address),
  ]);
  // A scheduled job's own chat closes between runs: it's listed with the job.
  const ofJobs = new Set(jobs.filter(ownsChat).map((job) => job.chat.lead?.session).filter(Boolean));
  for (const fleet of closedSince(watched, notes, { running, suspended: new Set(snap.suspended.map((s) => s.id)) })) {
    if (fleet.leads.some((lead) => ofJobs.has(lead.session))) continue;
    await saveClosed(dir, { ...fleet, leads: await Promise.all(fleet.leads.map(finalLead)) });
    console.log(new Date().toISOString(), `"${fleet.name}" closed; kept to reopen`);
  }
  for (const record of reopened(await listClosed(dir), notes)) await removeClosed(dir, record.id);
  watched = notes;
  for (const address of leadNotes.keys()) if (!running.has(address)) leadNotes.delete(address);
  const text = JSON.stringify(notes);
  if (file && text !== watchedText) {
    await writeWatch(file, notes);
    watchedText = text;
  }
  // What the page shows of each closed fleet.
  return (await listClosed(dir)).map(({ leads, ...record }) => ({
    ...record,
    leads: leads.map(({ address, app, name, cwd, session }) => ({ address, app, name, cwd, session })),
  }));
}

// Wake every fleet whose snooze is over, and resume every suspended fleet
// whose wake time has come. Fleets snoozed or suspended until woken stay. A
// fleet that wouldn't resume is tried again every 10 minutes.
const RESUME_RETRY_MS = 600_000;
const resumeFailed = new Map();
let waking = false;
async function wakeDue() {
  if (dev || waking || !current) return;
  waking = true;
  let woke = false;
  try {
    const env = await overlordEnv();
    for (const fleet of current.fleets) {
      if (fleet.snooze?.until == null || fleet.snooze.until > Date.now() || !fleet.agents[0]) continue;
      try {
        await run('bash', [overlord, 'wake', fleet.agents[0].address], env);
        console.log(new Date().toISOString(), `woke "${fleet.snooze.name}"`);
        woke = true;
      } catch (error) {
        console.error(new Date().toISOString(), `couldn't wake "${fleet.name}": ${error.message}`);
      }
    }
    for (const fleet of current.suspended ?? []) {
      if (fleet.wake == null || fleet.wake > Date.now() || (resumeFailed.get(fleet.id) ?? 0) > Date.now() - RESUME_RETRY_MS) continue;
      try {
        await run('bash', [overlord, 'resume', fleet.id, '--wake'], env, SLOW_ACTION_MS);
        console.log(new Date().toISOString(), `resumed "${fleet.name}"`);
        woke = true;
      } catch (error) {
        resumeFailed.set(fleet.id, Date.now());
        console.error(new Date().toISOString(), `couldn't resume "${fleet.name}": ${(error.stderr || error.message).trim()}`);
      }
    }
  } finally {
    waking = false;
  }
  if (woke) schedule();
}

// The scheduled jobs (jobs.mjs), read again whenever one changes, and the
// board's last look at the fleets as it was, for running them (jobrun.mjs):
// what the page gets has the jobs marked on it.
let jobs = [];
let look = null;

// The stable board runs the jobs. A dev board runs only those in a folder of
// their own (OVERLORD_JOBS_DIR), for trying a change to how they run.
const runsJobs = !dev || Boolean(process.env.OVERLORD_JOBS_DIR);
// hc as the user's own shell would run it: the words it sends are theirs.
function hcAsUser(args) {
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  return run(hc, args, env, SEND_TIMEOUT_MS);
}
const tickJobs = jobRunner({
  dir: jobsDir(),
  now: Date.now,
  log: (text) => console.log(new Date().toISOString(), text),
  facts: async (address) => JSON.parse(await run(hc, ['get', address, '--json'])),
  noteLead,
  finalLead,
  branch: branchChat,
  hc: hcAsUser,
  overlord: async (args) => run('bash', [overlord, ...args], await overlordEnv(), SLOW_ACTION_MS)
    .catch((error) => { throw new Error((error.stderr || error.message).replace(/^overlord: /, '').trim()); }),
});

function runJobs() {
  if (runsJobs && look) tickJobs(look).catch((error) => console.error(new Date().toISOString(), `couldn't run the jobs: ${error.message}`));
}

async function readJobs() {
  jobs = await listJobs(jobsDir());
}

// A job changed: show it, and run it if it's due now.
let jobsTimer = null;
function jobsChanged() {
  if (jobsTimer) return;
  jobsTimer = setTimeout(async () => {
    jobsTimer = null;
    await readJobs();
    if (!current || !look) return;
    current = { ...current, fleets: markJobs(look.board.fleets, jobs) };
    broadcast();
    runJobs();
  }, 100);
}

// The email triggers (triggers.mjs) and how reading the mail goes, read again
// whenever one changes. As with jobs, the stable board runs them, and a dev
// board only those in a folder of their own (OVERLORD_TRIGGERS_DIR).
let triggers = [];
let mail = null;
const runsTriggers = config.emailTriggers.enabled && (!dev || Boolean(process.env.OVERLORD_TRIGGERS_DIR));
// A fleet just started takes a few seconds to reach the board.
const STARTING_MS = 90_000;
const tickTriggers = triggerRunner({
  dir: triggersDir(),
  now: Date.now,
  log: (text) => console.log(new Date().toISOString(), text),
  emailsSince: (since) => emailsSince(since),
  withoutJunk: (emails) => withoutJunk(emails),
  containing: (emails, text) => containing(emails, text),
  start: startTriggered,
  tell: tellTriggered,
  isOpen: (run) => Date.now() - run.at < STARTING_MS || current.fleets.some((f) => f.agents.some((a) => a.address === run.address && a.state !== 'gone')),
});

function runTriggers() {
  if (runsTriggers && current) tickTriggers().catch((error) => console.error(new Date().toISOString(), `couldn't run the email triggers: ${error.message}`));
}

async function readTriggers() {
  if (!config.emailTriggers.enabled) return;
  [triggers, mail] = await Promise.all([listTriggers(triggersDir()), readMailState(triggersDir())]);
}

let triggersTimer = null;
function triggersChanged() {
  if (triggersTimer) return;
  triggersTimer = setTimeout(async () => {
    triggersTimer = null;
    await readTriggers();
    if (!current) return;
    broadcast();
    runTriggers();
  }, 100);
}

// Start a fleet for an email with the configured kind.
async function startTriggered(trigger, email) {
  const context = await taskContext();
  const last = current.fleets.filter((f) => !f.overlord).length + 1;
  const body = { kind: config.emailTriggers.kind, title: titleOf(email.subject, trigger.name), request: requestFor(trigger, email), agent: 'claude', at: Math.min(trigger.priority, last) };
  const plan = taskPlan(body, context);
  await mkdir(plan.cwd, { recursive: true });
  try {
    const { address } = JSON.parse(await run('bash', [overlord, ...plan.args], await overlordEnv(), SLOW_ACTION_MS));
    schedule();
    return address;
  } catch (error) {
    throw new Error((error.stderr || error.message).replace(/^overlord: /, '').trim());
  }
}

// Send a fleet a trigger started earlier a message, or say why it must wait.
async function tellTriggered(address, text) {
  const fleet = current.fleets.find((f) => f.agents.some((a) => a.address === address));
  const agent = fleet?.agents.find((a) => a.address === address);
  if (!agent) return 'Its fleet is still starting: it gets this next.';
  // hc won't type over a question, and the board never forces it.
  if (agent.state === 'blocked') return 'Its fleet is waiting on your answer: it gets this after that.';
  // '--': the message is never an option.
  await hcAsUser(['send', address, '--', text]).catch((error) => { throw new Error((error.stderr || error.message).trim()); });
  // Its answer would go unseen until the fleet woke.
  if (fleet.snooze) await run('bash', [overlord, 'wake', address], await overlordEnv(), SLOW_ACTION_MS).catch((error) => console.error(new Date().toISOString(), `couldn't wake ${address}: ${error.message}`));
  return null;
}

// Copy a Claude conversation for a job, without opening a tab: resumed as a
// fork for one answer. A long one is summarized in the copy, since every run
// reads the whole conversation again. Gives the copy's session.
const SUMMARIZE_OVER_TOKENS = 100_000;
const BRANCH_TIMEOUT_MS = 900_000;
async function branchChat(job) {
  const { lead } = job.chat.from;
  const long = lead.transcript ? contextTokens(await readTail(lead.transcript)) > SUMMARIZE_OVER_TOKENS : false;
  const prompt = long
    ? `/compact This copy of the conversation is only for this scheduled job, so keep everything it needs: ${job.message.replace(/\s+/g, ' ')}`
    : "This is now a copy of the conversation, for a job I'll schedule in it. Don't do anything yet: reply only \"ok\".";
  const model = lead.argv.indexOf('--model');
  const args = ['-p', prompt, '--resume', lead.session, '--fork-session', '--tools', '', '--output-format', 'json', ...(model < 0 ? [] : lead.argv.slice(model, model + 2))];
  // Not as the board's own terminal, or hc would take the board for an agent.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('HC_')));
  const out = await new Promise((resolve, reject) => {
    const child = execFile('claude', args, { cwd: lead.cwd, env, timeout: BRANCH_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve(JSON.parse(stdout));
    });
    child.stdin.end();
  });
  if (out.is_error || !out.session_id) throw new Error(String(out.result || 'Claude gave no session.'));
  console.log(new Date().toISOString(), `job "${job.name}": branched from "${job.chat.from.name}"${long ? ', summarized' : ''}`);
  return out.session_id;
}

// The session a Claude or Codex agent is on now, or null when it can't be told.
async function sessionNow(agent) {
  try {
    const { foreground } = JSON.parse(await run(hc, ['get', agent.address, '--json']));
    if (agent.app === 'claude-code') return (await sessionOf(foreground.pid)).sessionId ?? null;
    const file = await codexFileOf(agent.address, foreground);
    return /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/.exec(file ?? '')?.[1] ?? null;
  } catch {
    return null;
  }
}

// Delete the secure texts of conversations that have ended (secure.mjs). One
// is still open while its agent runs on the same session, or on one that
// can't be told; while another agent has it open, as after a resume; or while
// its fleet is suspended.
const secureMissing = new Map();
let droppingSecure = false;
async function dropSecure(snap) {
  if (droppingSecure) return;
  droppingSecure = true;
  try {
    const agents = [...snap.fleets.flatMap((f) => [...f.agents, ...f.worker_rows]), ...snap.elsewhere]
      .filter((a) => ['claude-code', 'codex'].includes(a.app) && a.state !== 'gone' && !a.address.includes('/'));
    const suspended = new Set([
      ...snap.suspended.flatMap((s) => s.leads.map((lead) => lead.session)),
      // A scheduled job's chat is closed only until its next run.
      ...jobs.map((job) => job.chat.lead?.session).filter(Boolean),
    ]);
    // Looked up only when a conversation isn't where it was, once a sweep.
    let open = null;
    const isLive = async ({ address, session }) => {
      const agent = agents.find((a) => a.address === address);
      if (agent) {
        const now = session && await sessionNow(agent);
        if (!now || now === session) return true;
      }
      if (!session) return false;
      if (suspended.has(session)) return true;
      open ??= new Set(await Promise.all(agents.map(sessionNow)));
      return open.has(session);
    };
    const gone = await sweepSecure(secureRecordsDir(), { isLive, missing: secureMissing });
    if (gone.ended || gone.old) console.log(new Date().toISOString(), `deleted secure text: ${gone.ended} ended conversation(s), ${gone.old} old file(s)`);
  } finally {
    droppingSecure = false;
  }
}

const clients = new Set();
const sentFromPage = [];
let current = null;
let lastError = null;
let timer = null;
let running = false;
let again = false;

// What kind each new answer is (needless.mjs), for the page to leave plain
// progress off "Needs you". Each is judged once, after the look that finds it,
// and the page hears as soon as it's known: `reply.kind`, or each part's for
// the overlord, whose reply gathers several. `reply.pending` is an earlier
// reply that needed the user and that they haven't read.
const judge = needlessJudge({
  onChange: (id, kind, reply) => {
    if (!dev && isHidden(kind)) saveHidden(hiddenFile(), id, kind, reply).catch((error) => console.error(new Date().toISOString(), `couldn't log a hidden reply: ${error.message}`));
    if (!current) return;
    noteUnread(current.fleets);
    broadcast();
  },
  log: (text) => console.error(new Date().toISOString(), text),
});
const unread = unreadReplies();
const partsOf = (fleet, agent) => (fleet.overlord && agent.reply?.parts) || [agent.reply];
const partId = (agent, part) => replyId({ address: agent.address, reply: part });
function judgeNew(fleets) {
  for (const fleet of fleets) {
    for (const agent of fleet.agents) {
      if (!judgeable(fleet, agent)) continue;
      const { earlier = [], user = '', user_at = null } = leadUps.get(agent.address) ?? {};
      const parts = partsOf(fleet, agent);
      parts.forEach((part, i) => judge.want(partId(agent, part), {
        text: part.text,
        user,
        answered: !fleet.overlord && user_at != null && part.at > user_at,
        earlier: fleet.overlord ? parts.slice(Math.max(0, i - 4), i).map((p) => p.text) : earlier,
        overlord: fleet.overlord,
        fleet: fleet.name,
      }));
    }
  }
  noteUnread(fleets);
}
function noteUnread(fleets) {
  for (const fleet of fleets) if (!fleet.overlord) for (const agent of fleet.agents) if (agent.reply) unread.note(agent, judge.of(replyId(agent)));
}
function judged(fleets) {
  return fleets.map((fleet) => ({
    ...fleet,
    agents: fleet.agents.map((agent) => {
      if (!agent.reply) return agent;
      const reply = { ...agent.reply, kind: judge.of(replyId(agent)), pending: fleet.overlord ? null : unread.pending(agent) };
      if (fleet.overlord && reply.parts) reply.parts = reply.parts.map((part) => ({ ...part, kind: judge.of(partId(agent, part)) }));
      return { ...agent, reply };
    }),
  }));
}

// Where each fleet stands (standing.mjs), for its row in the Fleets table: read
// from what everyone in it last said, after the look that finds something new,
// and the page hears as soon as it's known. The overlord's own row shows what
// it said, and a dev board reads only while a page is open.
const standing = standings({
  onChange: () => { if (current) broadcast(); },
  log: (text) => console.error(new Date().toISOString(), text),
});
// The command each program runs, looked up once.
const commands = new Map();
async function noteStandings(fleets) {
  standing.keep(fleets.map((fleet) => fleet.id));
  if (dev && !clients.size) return;
  const programs = fleets.filter((f) => !f.overlord).flatMap((f) => [...f.agents, ...f.worker_rows]).filter((a) => a.state === 'live');
  await Promise.all(programs.filter((p) => !commands.has(p.address)).map(async (p) => {
    const argv = await run(hc, ['get', p.address, '--json']).then((out) => JSON.parse(out).foreground?.argv, () => null);
    if (argv) commands.set(p.address, commandOf(argv));
  }));
  const running = new Set(programs.map((p) => p.address));
  for (const address of commands.keys()) if (!running.has(address)) commands.delete(address);
  const about = (address) => ({ user: leadUps.get(address)?.user, ...underWays.get(address) });
  for (const fleet of fleets) {
    const facts = fleet.overlord ? null : factsOf(fleet, { about, commands, fleets });
    if (facts) standing.want(fleet.id, facts);
  }
}

// What the page gets: the latest snapshot, the last refresh error, the
// messages sent from the page, which board this is, and which server run sent
// it. A new run means new code, so the page reloads.
function message() {
  return { ...current, settings, fleets: current?.fleets && judged(current.fleets).map((fleet) => ({ ...fleet, standing: standing.of(fleet.id) })), jobs: jobs.map(publicJob), triggers: triggers.map(publicTrigger), mail, error: lastError, messages: sentFromPage, board: dev ? 'dev' : 'stable', boot: BOOT };
}

function broadcast() {
  const payload = JSON.stringify(message());
  for (const res of clients) res.write(`data: ${payload}\n\n`);
}

async function refresh() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    const asOf = Date.now();
    const snap = await snapshot();
    await readJobs();
    // Keeping closed fleets mustn't stop the board showing the open ones.
    const closed = await noteClosed(snap).catch((error) => {
      console.error(new Date().toISOString(), `couldn't keep closed fleets: ${error.message}`);
      return current?.closed ?? [];
    });
    look = { board: snap, notes: watched ?? {}, asOf };
    current = { ...snap, fleets: markJobs(snap.fleets, jobs), closed };
    judgeNew(current.fleets);
    noteStandings(current.fleets).catch((error) => console.error(new Date().toISOString(), `couldn't tell where the fleets stand: ${error.message}`));
    lastError = null;
    wakeDue();
    runJobs();
    dropSecure(snap).catch((error) => console.error(new Date().toISOString(), `couldn't delete secure text: ${error.message}`));
  } catch (error) {
    lastError = error.message;
    console.error(new Date().toISOString(), lastError);
  } finally {
    running = false;
  }
  broadcast();
  if (again) {
    again = false;
    schedule();
  }
}

function schedule() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    refresh();
  }, REFRESH_DEBOUNCE_MS);
}

// Every change to an agent or to the window's layout schedules a refresh.
function follow(args) {
  const child = spawn(hc, ['events', '--json', ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
  child.stdout.on('data', schedule);
  child.on('exit', () => setTimeout(() => follow(args), 5000));
}

function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

// The JSON body of a request from the board's own page, or null after
// refusing it. Another site open in the browser can send requests here too.
async function pageRequest(req, res) {
  if (!fromBoardPage(req.headers.origin, port) || !String(req.headers['content-type']).startsWith('application/json')) {
    reply(res, 403, { error: 'Only the Overlord Board page can do that.' });
    return null;
  }
  try {
    const body = JSON.parse(await readBody(req));
    if (!current) await refresh();
    return body;
  } catch {
    reply(res, 400, { error: "The request wasn't readable." });
    return null;
  }
}

// A fleet terminal's screen and recent history, for the page's fleet view:
// GET /api/screen?address=t7. Only for a lead or worker of a fleet on the board.
async function screen(url, res) {
  const address = url.searchParams.get('address');
  if (!current) await refresh();
  const known = (current?.fleets ?? []).some((f) => [...f.agents, ...(f.worker_rows ?? [])].some((a) => a.address === address));
  if (!known) {
    reply(res, 404, { error: "That's not a terminal in one of your fleets." });
    return;
  }
  const text = await run(hc, ['read', address, '--lines', String(SCREEN_LINES)]).catch((error) => {
    throw Object.assign(error, { status: 502 });
  });
  reply(res, 200, { address, text });
}

// The prompt an agent is blocked on right now, or null.
async function promptNow(address) {
  const state = await run(hc, ['get', address, '--json']).then((out) => JSON.parse(out).status?.state, () => null);
  return state === 'blocked' ? promptOn(await run(hc, ['read', address, '--lines', '0']).catch(() => '')) : null;
}

// Whether, within a couple of seconds, the agent shows this same prompt with
// its cursor where `ready` wants it.
const MOVE_WAIT_MS = 3000;
async function cursorMoved(address, signature, ready) {
  for (const until = Date.now() + MOVE_WAIT_MS; Date.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const prompt = await promptNow(address);
    if (!prompt || promptSignature(prompt) !== signature) return false;
    if (ready(prompt.cursor)) return true;
  }
  return false;
}

// Answer the prompt a fleet's agent is blocked on with one of its numbered
// choices: POST /api/answer { address, signature, n, text }, with text, the
// user's own words, for the choice that takes them. Pressed and typed as the
// user would in the tab, and only if the agent still shows that prompt, so
// a click can't land on a different prompt that came up since the page drew it.
// A question its hook gave (questions.mjs) is answered through that hook, every
// part at once: { address, signature, answers: [{ picked, text }] }. So is a
// permission prompt its hook gave, with the number of the choice, n.
async function answer(req, res) {
  const body = await pageRequest(req, res);
  if (!body) return;
  const { address, signature, n, text } = body;
  const agent = current.fleets.flatMap((f) => [...f.agents, ...(f.worker_rows ?? [])]).find((a) => a.address === address);
  if (!agent || typeof address !== 'string') {
    reply(res, 404, { error: "That's not a terminal in one of your fleets." });
    return;
  }
  if (body.answers !== undefined || fromHook(signature)) {
    await answerAsked(address, signature, body, res);
    return;
  }
  const prompt = await promptNow(address);
  if (!prompt) {
    reply(res, 409, { error: "It isn't waiting on a choice any more." });
    return;
  }
  if (promptSignature(prompt) !== signature) {
    reply(res, 409, { error: 'Its prompt has changed since the page showed it. Read it again before answering.' });
    return;
  }
  let steps;
  try {
    steps = answerSteps(prompt, { n, text });
  } catch (error) {
    if (!error.status) throw error;
    reply(res, error.status, { error: error.message });
    return;
  }
  const { choice } = steps;
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  try {
    if (steps.move) {
      await run(hc, ['keys', address, steps.move], env);
      if (!(await cursorMoved(address, signature, steps.ready))) {
        reply(res, 409, { error: "Its prompt didn't respond as expected, so nothing was answered. Look at its tab in Herdr." });
        return;
      }
    }
    // --force: hc otherwise won't type into a prompt, which is the point here.
    if (steps.text != null) await run(hc, ['send', '--force', address, '--', steps.text], env, SEND_TIMEOUT_MS);
    else await run(hc, ['keys', address, steps.key], env);
  } catch (error) {
    reply(res, 502, { error: error.stderr || error.message });
    return;
  }
  // What the user typed stays out of the log.
  console.log(new Date().toISOString(), `page: answered ${address} with ${n}. ${choice.label}`);
  reply(res, 200, { answered: true, label: choice.label });
  // Once the agent has drawn what comes next: its next part, or its work.
  setTimeout(() => refresh().catch(() => {}), 1000);
}

// Answer the question or permission prompt `id`, which an agent's hook waits
// on, if it still does.
async function answerAsked(address, id, given, res) {
  const gone = { error: "It isn't waiting on that any more: it was answered or dismissed in its tab." };
  const { pid } = await claudeNow(address);
  const asked = pid ? await pendingQuestion(questionsDir(), pid, (q) => q.id === id) : null;
  if (!asked) {
    reply(res, 409, gone);
    return;
  }
  let answers;
  let label;
  try {
    if (asked.permission) ({ label, decision: answers } = permissionChoice(asked.permission, given.n));
    else answers = answersFrom(asked.questions, given.answers);
  } catch (error) {
    if (!error.status) throw error;
    reply(res, error.status, { error: error.message });
    return;
  }
  if (!(await giveAnswers(questionsDir(), id, answers))) {
    reply(res, 409, gone);
    return;
  }
  console.log(new Date().toISOString(), label ? `page: answered ${address}'s permission prompt with ${label}` : `page: answered ${address}'s question`);
  reply(res, 200, { answered: true, label });
  setTimeout(() => refresh().catch(() => {}), 1000);
}

// Save a file the user uploads into a fleet agent's folder, for them to point
// the agent at: POST /api/upload?address=t7&name=<file name>, the file as the
// body (application/octet-stream, which another site can't send without
// asking first). Without an address, into the overlord's folder. Gives
// { path, name, bytes }; a name already taken gets -2, -3….
const UPLOAD_LIMIT = 200 * 1024 * 1024;
async function upload(url, req, res) {
  const agent = await fileTaker(url, req, res);
  if (!agent) return;
  try {
    const saved = await saveUpload(agent.folder, uploadName(url.searchParams.get('name')), req, { limit: UPLOAD_LIMIT });
    console.log(new Date().toISOString(), `page: uploaded ${saved.name} (${saved.bytes} bytes) for ${agent.address}`);
    reply(res, 200, saved);
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

// Save text the user wants kept out of the conversation in a private file in
// a fleet agent's folder (secure.mjs), for it to read: POST
// /api/secure-text?address=t7&label=<what it is>, the text as the body, sent
// as an upload is. Gives { path }. The text is never logged or sent back.
async function secureText(url, req, res) {
  const agent = await fileTaker(url, req, res);
  if (!agent) return;
  try {
    const saved = await saveSecure(secureRecordsDir(), agent.folder, ownerName(agent.address, await sessionNow(agent)), url.searchParams.get('label'), req);
    console.log(new Date().toISOString(), `page: saved secure text for ${agent.address}`);
    reply(res, 200, saved);
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

// Hold a file attached to the New fleet form until its fleet starts
// (held.mjs): POST /api/new-task-file?name=<file name>, the file as the body,
// sent as an upload is. Gives { id, name, bytes }; /api/new-task and /api/job
// take the ids as `files`.
async function holdNewTaskFile(url, req, res) {
  if (!sentAsFile(req, res)) return;
  try {
    await sweepHeld(heldDir());
    const held = await holdFile(heldDir(), uploadName(url.searchParams.get('name')), req, { limit: UPLOAD_LIMIT });
    console.log(new Date().toISOString(), `page: holding ${held.name} (${held.bytes} bytes) for a new fleet`);
    reply(res, 200, held);
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

// Whether a request is a file or text the board's page sent; if not, it's refused.
function sentAsFile(req, res) {
  if (fromBoardPage(req.headers.origin, port) && String(req.headers['content-type']) === 'application/octet-stream') return true;
  reply(res, 403, { error: 'Only the Overlord Board page can do that.' });
  return false;
}

// The agent that a request with a file or text for it names (the overlord
// without an address), or null once the request has been refused.
async function fileTaker(url, req, res) {
  if (!sentAsFile(req, res)) return null;
  if (!current) await refresh();
  const fleets = current?.fleets ?? [];
  const address = url.searchParams.get('address') || fleets.find((f) => f.overlord)?.agents[0]?.address;
  const agent = fleets.flatMap((f) => [...f.agents, ...(f.worker_rows ?? [])]).find((a) => a.address === address);
  if (!agent) {
    reply(res, 404, { error: "That's not a terminal in one of your fleets." });
    return null;
  }
  if (address.includes('/') || !['claude-code', 'codex'].includes(agent.app)) {
    reply(res, 400, { error: 'Only a Claude or Codex agent on this Mac can take files.' });
    return null;
  }
  if (!agent.folder || !(await stat(agent.folder).then((s) => s.isDirectory(), () => false))) {
    reply(res, 400, { error: `Its folder, ${agent.folder ?? 'unknown'}, isn't there.` });
    return null;
  }
  return agent;
}

// A page of a Claude or Codex agent's conversation, for focus mode:
// GET /api/history?address=t7[&before=<ms>][&limit=40] gives { messages, more },
// oldest first, from the end back or from just before `before`. Any other
// agent's conversation isn't kept where the board can read it.
async function history(url, res) {
  const address = url.searchParams.get('address');
  if (!current) await refresh();
  const agent = (current?.fleets ?? []).flatMap((f) => [...f.agents, ...(f.worker_rows ?? [])]).find((a) => a.address === address);
  if (!agent) {
    reply(res, 404, { error: "That's not a terminal in one of your fleets." });
    return;
  }
  const before = Number(url.searchParams.get('before')) || Infinity;
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 40, 1), 100);
  const local = !address.includes('/') && ['claude-code', 'codex'].includes(agent.app);
  const fg = local ? await run(hc, ['get', address, '--json']).then((out) => JSON.parse(out).foreground ?? {}, () => ({})) : {};
  const pid = /^\d+$/.test(String(fg.pid ?? '')) ? String(fg.pid) : null;
  let file = null;
  if (pid && agent.app === 'claude-code') file = (await sessionOf(pid).catch(() => null))?.file ?? null;
  if (pid && agent.app === 'codex') file = await codexFileOf(address, fg);
  if (!file) {
    reply(res, 200, { address, messages: [], more: false, unavailable: true });
    return;
  }
  reply(res, 200, { address, ...(await historyOf(file, { before, limit }, agent.app === 'codex' ? codexConversation : undefined)) });
}

// A Claude agent's effort, for the effort button in its message boxes and the
// fleet page's Effort picker:
// GET /api/effort?address=t7 gives { effort, locked }. effort is the level it
// runs at (null when nothing says), locked the level CLAUDE_CODE_EFFORT_LEVEL
// fixed when it started (null when /effort can change it).
async function effortNow(url, res) {
  const address = url.searchParams.get('address');
  if (!current) await refresh();
  const agent = (current?.fleets ?? []).flatMap((f) => [...f.agents, ...(f.worker_rows ?? [])]).find((a) => a.address === address);
  if (!agent) {
    reply(res, 404, { error: "That's not a terminal in one of your fleets." });
    return;
  }
  if (agent.app !== 'claude-code') {
    reply(res, 200, { address, effort: null, locked: null });
    return;
  }
  reply(res, 200, { address, ...(await effortFacts(address)) });
}

// The last level the page set for each agent while it worked, by address, as
// { level, at }: its transcript doesn't have it (see effortOf).
const effortPicks = new Map();

const terminalOf = async (address) => JSON.parse(await run(hc, ['get', address, '--json']));

async function effortFacts(address) {
  const facts = await terminalOf(address);
  const pid = String(facts.foreground?.pid ?? '');
  if (!/^\d+$/.test(pid)) return { effort: null, locked: null };
  const [withEnv, command, session] = await Promise.all([
    run('ps', ['eww', '-o', 'command=', '-p', pid]).catch(() => ''),
    run('ps', ['ww', '-o', 'command=', '-p', pid]).catch(() => ''),
    sessionOf(pid).catch(() => null),
  ]);
  const locked = lockedEffort(withEnv.trim(), command.trim());
  const tail = session?.file ? await readTail(session.file, EFFORT_TAIL_BYTES).catch(() => '') : '';
  return { effort: locked ?? effortOf(tail, effortPicks.get(address)) ?? startedAt(facts.foreground?.argv), locked };
}

// Whether an agent's turn goes past `turn` within a second: Herdr counts an
// /effort as a turn within half a second, when it does at all.
async function turnedSince(address, turn) {
  for (let tries = 0; tries < 4; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    if ((await terminalOf(address)).turn > turn) return true;
  }
  return false;
}

// Change a Claude agent's effort from the page: POST /api/effort with
// { address, level } types /effort <level> in its tab, as the user's own
// shell would (see sendMessage). Except for max, Claude Code also keeps the
// level as the user's default for new sessions, as when they type it. It
// answers once the level is in, so a message sent next is answered at it.
async function setEffort(req, res) {
  const body = await pageRequest(req, res);
  if (!body) return;
  let args;
  try {
    args = effortArgs(body, current);
  } catch (error) {
    reply(res, 400, { error: error.message });
    return;
  }
  const address = args[1];
  const { locked } = await effortFacts(address).catch(() => ({ locked: null }));
  if (locked) {
    reply(res, 409, { error: `CLAUDE_CODE_EFFORT_LEVEL fixed it at ${locked} when it started, so /effort can't change it.` });
    return;
  }
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  try {
    const agent = await terminalOf(address);
    const at = Date.now();
    await typeUnnoticed(agent, {
      type: () => run(hc, args, env, SEND_TIMEOUT_MS),
      markRead: (turn) => run(hc, ['label', address, `herdr.seen=${turn}`]),
      tookTurn: () => turnedSince(address, agent.turn),
    });
    if (agent.status?.state === 'working') effortPicks.set(address, { level: body.level, at });
    else effortPicks.delete(address);
  } catch (error) {
    reply(res, 400, { error: error.stderr || error.message });
    return;
  }
  console.log(new Date().toISOString(), `page: ${args[2]} for ${address}`);
  reply(res, 200, { sent: true, level: body.level });
}

// The takedown plan for closing a fleet, for the page's "Are you sure?" box:
// GET /api/close-plan?address=t7, for a fleet's lead.
async function closePlan(url, res) {
  if (!current) await refresh();
  let args;
  try {
    args = closeArgs({ address: url.searchParams.get('address') }, current);
  } catch (error) {
    reply(res, 400, { error: error.message });
    return;
  }
  const plan = JSON.parse(await run('bash', [overlord, ...args], await overlordEnv()));
  reply(res, 200, { ...plan, items: closeItems(plan) });
}

// Close a fleet: POST /api/close {address, expect}. It ends only what the
// page listed (expect), and refuses while anything in it is busy.
async function closeFleet(req, res) {
  const body = await pageRequest(req, res);
  if (!body) return;
  const env = await overlordEnv();
  let args;
  try {
    const ask = closeArgs(body, current);
    const plan = JSON.parse(await run('bash', [overlord, ...ask], env));
    // With the plan's own options, if any, so it ends what the plan said.
    args = [...confirmClose(body, plan), ...ask.slice(2)];
  } catch (error) {
    reply(res, 409, { error: error.stderr || error.message });
    return;
  }
  try {
    const out = await run('bash', [overlord, ...args], env, CLOSE_TIMEOUT_MS);
    console.log(new Date().toISOString(), `page: ${args.join(' ')}`);
    reply(res, 200, JSON.parse(out));
  } catch (error) {
    // overlord.sh exits 5 when something it ended is still running.
    const message = error.code === 5 ? "Some of it is still running. Ask the overlord to look." : (error.stderr || error.message);
    reply(res, 502, { error: message });
  }
  schedule();
}

// "Got it" on a lead: POST /api/seen {address} marks its latest answer seen.
async function markSeen(req, res) {
  const body = await pageRequest(req, res);
  if (!body) return;
  let args;
  try {
    args = seenArgs(body, current);
  } catch (error) {
    reply(res, 400, { error: error.message });
    return;
  }
  try {
    await run(hc, args);
    // The user is done with a scheduled run: its chat closes until the next.
    const turn = current.fleets.flatMap((f) => f.agents).find((a) => a.address === body.address)?.turn;
    for (const job of jobs.filter((j) => ownsChat(j) && j.chat.open?.address === body.address)) {
      await updateJob(jobsDir(), job.id, (j) => (j.run ? null : { chat: { close: { turn } } }));
    }
    reply(res, 200, { seen: true });
  } catch (error) {
    reply(res, 502, { error: error.stderr || error.message });
  }
  schedule();
}

// "Didn't need me" in focus mode: POST /api/unneeded {address, why, text, at, turn}
// keeps the reply the user marked (unneeded.mjs). The page also presses Got it.
async function markUnneeded(req, res) {
  const body = await pageRequest(req, res);
  if (!body) return;
  let record;
  try {
    record = unneededRecord(body, current);
  } catch (error) {
    reply(res, 400, { error: error.message });
    return;
  }
  try {
    await saveUnneeded(unneededFile(), record);
    reply(res, 200, { saved: true });
  } catch (error) {
    reply(res, 500, { error: error.message });
  }
}

// A file an agent linked in a reply, for the page: GET /api/file-info says
// what it is, and GET /api/file serves it, each with ?address=<the agent>&path=<the link>.
// Only a file some agent in that fleet linked, inside that agent's folder,
// with a name that doesn't look like it holds secrets. With &in=<a linked
// markdown file>, path is a picture that file shows, as the file has it.
async function linkedFile(url) {
  if (!current) await refresh();
  const address = url.searchParams.get('address');
  const fleet = current.fleets.find((f) => [...f.agents, ...f.worker_rows].some((a) => a.address === address));
  const agent = fleet && [...fleet.agents, ...fleet.worker_rows].find((a) => a.address === address);
  if (!agent) throw Object.assign(new Error("That's not an agent in one of your fleets."), { status: 404 });
  const refused = (error) => { throw Object.assign(error, { status: 403 }); };
  const inside = url.searchParams.get('in');
  const doc = await fileLinkedIn(fleet, agent, inside ?? url.searchParams.get('path'));
  if (!inside) return doc;
  if (doc.kind !== 'markdown') throw Object.assign(new Error('Only a markdown file shows pictures.'), { status: 400 });
  const picture = await pictureIn(doc.path, url.searchParams.get('path') ?? '', doc.folder).catch(refused);
  return { ...picture, name: path.basename(picture.path), rel: path.relative(doc.folder, picture.path), from: doc.from };
}

// The file at `link`, as `agent` would read it, if an agent in `fleet` linked it.
async function fileLinkedIn(fleet, agent, link) {
  const wanted = localPath(link, agent.folder);
  if (!wanted) throw Object.assign(new Error("That isn't a file on this Mac."), { status: 400 });
  const agents = [...fleet.agents, ...fleet.worker_rows];
  const linkedIt = (a) => linked(a.address).some((l) => localPath(l.href, a.folder) === wanted);
  let linker = agents.find(linkedIt);
  // Linked further back than the end of the conversation the board reads.
  if (!linker) {
    await Promise.all(agents.map((a) => recallLinks(a.address)));
    linker = agents.find(linkedIt);
  }
  if (!linker) throw Object.assign(new Error('No agent in this fleet linked to that file.'), { status: 403 });
  const file = await servable(wanted, linker.folder).catch((error) => { throw Object.assign(error, { status: 403 }); });
  return { ...file, name: path.basename(file.path), rel: path.relative(linker.folder, wanted), from: linker.address, folder: linker.folder };
}

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

// Text is served as plain text and pictures as pictures. Anything else only
// downloads: an HTML page or SVG served from here could act as the board.
function serveLinkedFile(file, download, res) {
  const type = file.kind === 'image' ? IMAGE_TYPES[path.extname(file.path).toLowerCase()]
    : file.kind === 'download' ? 'application/octet-stream' : 'text/plain; charset=utf-8';
  const headers = {
    'content-type': type,
    'content-length': file.size,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
  };
  if (download || file.kind === 'download') headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`;
  res.writeHead(200, headers);
  createReadStream(file.path).pipe(res);
}

// A linked file's changes, for its page to show them as they're saved:
// GET /api/file-events?address=<the agent>&path=<the link>, server-sent
// events, a `change` each time the file is saved, replaced or deleted, or,
// for a markdown file, one of the pictures it shows is.
async function fileEvents(url, req, res) {
  let file;
  try {
    file = await linkedFile(url);
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  res.write('event: ping\ndata: 1\n\n');
  const changed = () => res.write('event: change\ndata: 1\n\n');
  const stop = file.kind === 'markdown' && !url.searchParams.has('in')
    ? watchDocument(file.path, () => picturesIn(file.path, file.folder), changed)
    : watchFileChanges(file.path, changed);
  const keepalive = setInterval(() => res.write('event: ping\ndata: 1\n\n'), KEEPALIVE_MS);
  req.on('close', () => {
    stop();
    clearInterval(keepalive);
  });
}

// Snooze (or suspend), wake, move or mark urgent a fleet, resume a suspended
// one, reopen a closed one, or forget either: POST /api/snooze, /api/wake,
// /api/place, /api/urgent, /api/resume, /api/reopen or /api/forget.
async function act(req, res, action) {
  const body = await pageRequest(req, res);
  if (!body) return;
  let args;
  try {
    args = actionArgs(action, body, current);
  } catch (error) {
    reply(res, 400, { error: error.message });
    return;
  }
  try {
    // Suspending ends agents and waits for them; resuming starts them.
    const slow = ['suspend', 'resume', 'reopen'].includes(args[0]);
    const out = await run('bash', [overlord, ...args], await overlordEnv(), slow ? SLOW_ACTION_MS : undefined);
    console.log(new Date().toISOString(), `page: ${args.join(' ')}`);
    reply(res, 200, JSON.parse(out));
    schedule();
  } catch (error) {
    const said = (error.stderr || error.message).replace(/^overlord: /, '').trim();
    reply(res, 400, {
      error: args[0] === 'suspend' && error.code === 4
        ? "Something in it started working or waiting on you, so nothing was closed. Try again once it's quiet."
        : said,
    });
  }
}

// The planner uses the configured repos folder and the board's latest roster.
async function taskContext() {
  const repos = await realpath(config.repos).catch((error) => {
    if (error.code === 'ENOENT') return config.repos;
    throw error;
  });
  const dirs = async (dir) => (await readdir(dir, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const day = new Date();
  const today = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const sources = { board: path.join(source, 'board'), skill: path.join(source, '..', 'SKILL.md'), scripts: source };
  // Attaching files renders the plan again after making its folder. Preserve
  // the initial occupancy checks so the second plan keeps that folder.
  const checked = new Map();
  const occupied = (folder) => {
    if (!checked.has(folder)) checked.set(folder, existsSync(folder));
    return checked.get(folder);
  };
  return { config, board: current, today, repos, workspaces: await dirs(repos), occupied, sources };
}

// Start a task from the page's + button: POST /api/new-task. With
// preview: true it only says where the task would go, or why it can't start.
// `files`, the ids of files attached to it (held.mjs), go into its folder.
async function newTask(req, res) {
  const body = await pageRequest(req, res);
  if (!body) return;
  let plan;
  let context;
  let files;
  try {
    context = await taskContext();
    plan = taskPlan(body, context);
    files = await heldFiles(heldDir(), body.files);
  } catch (error) {
    // A preview of a form not filled in yet isn't a failed request.
    reply(res, body.preview === true ? 200 : 400, { error: error.message });
    return;
  }
  const shown = { kind: plan.kind, agent: plan.agent, cwd: shortPath(plan.cwd, context.repos), create: plan.create, tab: plan.tab, name: plan.name, at: plan.at };
  if (body.preview === true) {
    reply(res, 200, shown);
    return;
  }
  try {
    if (plan.create) await mkdir(plan.cwd, { recursive: true });
    // The same plan again, now that the files have their names in its folder.
    if (files.length) plan = taskPlan(body, { ...context, attached: await placeHeld(files, plan.cwd) });
    const out = JSON.parse(await run('bash', [overlord, ...plan.args], await overlordEnv(), SLOW_ACTION_MS));
    await dropHeld(heldDir(), files).catch(() => {});
    console.log(new Date().toISOString(), `page: new ${plan.kind} task "${plan.tab}" as ${out.address}`);
    reply(res, 200, { ...shown, ...out });
    schedule();
  } catch (error) {
    reply(res, 400, { error: (error.stderr || error.message).replace(/^overlord: /, '').trim() });
  }
}

// A scheduled job from the page: POST /api/job { action, ... }. add makes one
// (with preview: true it only says when it would run, or why it can't), and
// { id } names the job to edit, pause, resume, run, open or delete. The
// stable board runs it: these only change its record, except open.
async function changeJob(req, res) {
  const body = await pageRequest(req, res);
  if (!body) return;
  const dir = jobsDir();
  const now = Date.now();
  try {
    if (body.action === 'add') {
      reply(res, 200, await addJob(body, now));
      return;
    }
    const job = jobs.find((j) => j.id === body.id);
    if (!job) throw new Error("That job isn't there any more.");
    if (body.preview === true) {
      const fields = jobFields({ ...job, ...body }, now);
      reply(res, 200, { when: describeRepeat(fields.repeat), next: nextOf(fields, now) });
      return;
    }
    if (body.action === 'open') {
      const open = job.chat.open?.address;
      const address = open ?? JSON.parse(await run('bash', [overlord, 'job', 'open', job.id], await overlordEnv(), SLOW_ACTION_MS)).leads[0];
      if (!open) await updateJob(dir, job.id, () => ({ chat: { open: { address, tab: null, at: Date.now() } } }));
      reply(res, 200, { address });
      schedule();
    } else if (body.action === 'delete') {
      await deleteJob(dir, job.id);
      reply(res, 200, { deleted: true });
      schedule();
    } else if (Object.hasOwn(CHANGES, body.action)) {
      const { name, message, repeat, until, tell } = { ...job, ...body };
      reply(res, 200, publicJob(await updateJob(dir, job.id, (j) => CHANGES[body.action](j, { name, message, repeat, until, tell }, now))));
    } else throw new Error(`Unknown action "${body.action}".`);
    console.log(new Date().toISOString(), `page: ${body.action} job "${job.name}"`);
  } catch (error) {
    // A preview of a form not filled in yet isn't a failed request.
    reply(res, body.preview === true ? 200 : 400, { error: (error.stderr || error.message).replace(/^overlord: /, '').trim() });
  }
}

// An email trigger from the page: POST /api/trigger { action, ... }. add makes
// one; { id } names the one to edit, pause, resume or delete. recent lists the
// latest emails that { from, subject, except, opening, contains } matches. start asks for a fleet on an
// email: the one with `key` among its runs, or else the latest that matches.
// The stable board starts it: these only change its record.
async function changeTrigger(req, res) {
  const body = await pageRequest(req, res);
  if (!body) return;
  if (!config.emailTriggers.enabled) {
    reply(res, 403, { error: 'Email triggers are disabled in the board config.' });
    return;
  }
  const dir = triggersDir();
  try {
    if (body.action === 'recent') {
      const found = await recentMatches(matchFields(body));
      reply(res, 200, { count: found.length, emails: found.slice(0, 5).map(({ key, subject, received, link }) => ({ key, subject, received, link })) });
      return;
    }
    if (body.action === 'add') {
      const trigger = await saveTrigger(dir, newTrigger(body));
      console.log(new Date().toISOString(), `page: new trigger "${trigger.name}"`);
      reply(res, 200, publicTrigger(trigger));
      return;
    }
    const trigger = triggers.find((t) => t.id === body.id);
    if (!trigger) throw new Error("That trigger isn't there any more.");
    if (body.action === 'delete') {
      await deleteTrigger(dir, trigger.id);
      reply(res, 200, { deleted: true });
    } else if (body.action === 'start') {
      const email = body.key ? trigger.runs.find((r) => r.email.key === body.key)?.email : (await recentMatches(trigger))[0];
      if (!email) throw new Error(body.key ? "That email isn't there any more." : 'No email in the past week matches it.');
      reply(res, 200, publicTrigger(await updateTrigger(dir, trigger.id, (t) => ({ runs: askedFor(t, email, Date.now()) })) ?? trigger));
    } else if (Object.hasOwn(TRIGGER_CHANGES, body.action)) {
      const { name, from, subject, except, opening, contains, message: text, priority, repeats } = { ...trigger, ...body };
      reply(res, 200, publicTrigger(await updateTrigger(dir, trigger.id, (t) => TRIGGER_CHANGES[body.action](t, { name, from, subject, except, opening, contains, message: text, priority, repeats }, Date.now())) ?? trigger));
    } else throw new Error(`Unknown action "${body.action}".`);
    console.log(new Date().toISOString(), `page: ${body.action} trigger "${trigger.name}"`);
  } catch (error) {
    reply(res, 400, { error: error.message });
  }
}

async function addJob(body, now) {
  const { how, fleet, agent } = jobChat(body, current);
  const last = current.fleets.filter((f) => !f.overlord).length + 1;
  const priority = how === 'same' ? fleet.priority : body.at ?? (fleet ? fleet.priority + 1 : 1);
  if (!Number.isInteger(priority) || priority < 1 || priority > last) throw new Error(`Choose a priority from 1 to ${last}.`);
  const name = typeof body.name === 'string' ? body.name : '';
  let chat, repoPath;
  if (how === 'new') {
    const { today, repos, occupied } = await taskContext();
    repoPath = repos;
    chat = newChat({ name, agent: body.agent }, { repos, today, occupied });
  } else {
    chat = {
      how,
      name: slug(name, 29) || 'job',
      from: readSnooze(fleet.name)?.name ?? fleet.name,
      open: how === 'same' ? { address: agent.address, tab: fleet.id, at: now } : null,
      // A preview only needs to know what kind of agent it is.
      lead: body.preview === true
        ? { app: agent.app, cwd: agent.folder, argv: [] }
        : await noteLead(JSON.parse(await run(hc, ['get', agent.address, '--json']))),
    };
  }
  const job = newJob(body, chat, { now, priority });
  // Only a chat of its own has a folder made for it, where attached files go.
  const files = how === 'new' ? await heldFiles(heldDir(), body.files) : [];
  const shown = { ...publicJob(job), cwd: shortPath(job.chat.cwd, repoPath) };
  if (body.preview === true) return shown;
  if (how === 'new') await mkdir(chat.cwd, { recursive: true });
  if (files.length) job.message = withFiles(job.message, await placeHeld(files, chat.cwd));
  await saveJob(jobsDir(), job);
  await dropHeld(heldDir(), files).catch(() => {});
  console.log(new Date().toISOString(), `page: new job "${job.name}", ${describeRepeat(job.repeat)}, ${how} chat`);
  return shown;
}

function shortPath(folder, repoPath) {
  // Planning uses real paths for matching. Show the configured alias if the
  // repos root is a symlink.
  const shown = repoPath ? path.join(config.repos, path.relative(repoPath, folder)) : folder;
  return shown.startsWith(os.homedir() + path.sep) ? `~${shown.slice(os.homedir().length)}` : shown;
}

// Type the user's message into the overlord's terminal: POST /api/message.
async function sendMessage(req, res) {
  const body = await pageRequest(req, res);
  if (!body) return;
  let args;
  try {
    args = messageArgs(body, current);
  } catch (error) {
    reply(res, 400, { error: error.message });
    return;
  }
  const to = args[1];
  // A lead waiting on a question in its tab must be answered there: hc send
  // won't type over the question, and the board never forces it.
  const lead = current.fleets.flatMap((f) => [...f.agents, ...(f.worker_rows ?? [])]).find((a) => a.address === to);
  if (lead?.state === 'blocked') {
    reply(res, 409, { error: "It's waiting on a question in its tab. Answer it there." });
    return;
  }
  // Sent as the user's own shell would send it, not as the board's terminal:
  // agents treat messages from other terminals as agent output. hc send waits
  // while the user is typing in that tab. The screen can't tell typed text
  // from Claude's grey suggestion, so the board doesn't look for a draft.
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  try {
    await run(hc, args, env, SEND_TIMEOUT_MS);
  } catch (error) {
    reply(res, 400, { error: error.stderr || error.message });
    return;
  }
  const text = body.text.trim();
  const shown = text.length > SHOWN_SENT ? `${text.slice(0, SHOWN_SENT)}… (${text.length.toLocaleString('en-US')} characters in all)` : text;
  sentFromPage.push({ at: Date.now(), to, text: shown });
  sentFromPage.splice(0, Math.max(0, sentFromPage.length - KEEP_MESSAGES));
  console.log(new Date().toISOString(), `page: message to ${to}`);
  reply(res, 200, { sent: true });
  broadcast();
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// The stable board serves the page built into web/dist.
async function serveBuilt(url, res) {
  const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.resolve(built, name);
  if (!file.startsWith(built + path.sep)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(file);
    const cache = name === 'index.html' ? 'no-store' : 'public, max-age=31536000, immutable';
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': cache });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}

let vite = null;
const server = http.createServer(async (req, res) => {
  // Only this machine's own pages may read it (no DNS rebinding).
  if (!allowedHosts.has(req.headers.host)) {
    res.writeHead(403).end();
    return;
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === 'POST' && ['/api/snooze', '/api/wake', '/api/place', '/api/urgent', '/api/rename', '/api/resume', '/api/reopen', '/api/forget'].includes(url.pathname)) {
    await act(req, res, url.pathname.slice('/api/'.length));
  } else if (req.method === 'POST' && url.pathname === '/api/seen') {
    await markSeen(req, res);
  } else if (req.method === 'POST' && url.pathname === '/api/unneeded') {
    await markUnneeded(req, res);
  } else if (req.method === 'POST' && url.pathname === '/api/new-task') {
    await newTask(req, res);
  } else if (req.method === 'POST' && url.pathname === '/api/new-task-file') {
    await holdNewTaskFile(url, req, res);
  } else if (req.method === 'POST' && url.pathname === '/api/job') {
    await changeJob(req, res);
  } else if (req.method === 'POST' && url.pathname === '/api/trigger') {
    await changeTrigger(req, res);
  } else if (req.method === 'POST' && url.pathname === '/api/close') {
    await closeFleet(req, res);
  } else if (url.pathname === '/api/file-info' && req.method === 'GET') {
    await linkedFile(url).then(
      ({ path: _real, folder: _folder, ...info }) => reply(res, 200, info),
      (error) => reply(res, error.status ?? 500, { error: error.message }),
    );
  } else if (url.pathname === '/api/file' && req.method === 'GET') {
    await linkedFile(url).then(
      (file) => serveLinkedFile(file, url.searchParams.has('download'), res),
      (error) => reply(res, error.status ?? 500, { error: error.message }),
    );
  } else if (url.pathname === '/api/file-events' && req.method === 'GET') {
    await fileEvents(url, req, res);
  } else if (url.pathname === '/api/close-plan' && req.method === 'GET') {
    await closePlan(url, res).catch((error) => reply(res, 502, { error: error.stderr || error.message }));
  } else if (req.method === 'POST' && url.pathname === '/api/upload') {
    await upload(url, req, res);
  } else if (req.method === 'POST' && url.pathname === '/api/secure-text') {
    await secureText(url, req, res);
  } else if (req.method === 'POST' && url.pathname === '/api/answer') {
    await answer(req, res);
  } else if (req.method === 'POST' && url.pathname === '/api/message') {
    await sendMessage(req, res);
  } else if (url.pathname === '/api/health' && req.method === 'GET') {
    reply(res, 200, { ok: true, board: dev ? 'dev' : 'stable' });
  } else if (url.pathname === '/api/effort' && req.method === 'GET') {
    await effortNow(url, res).catch((error) => reply(res, error.status ?? 500, { error: error.message }));
  } else if (req.method === 'POST' && url.pathname === '/api/effort') {
    await setEffort(req, res).catch((error) => reply(res, 500, { error: error.message }));
  } else if (url.pathname === '/api/history' && req.method === 'GET') {
    await history(url, res).catch((error) => reply(res, error.status ?? 500, { error: error.message }));
  } else if (url.pathname === '/api/screen' && req.method === 'GET') {
    await screen(url, res).catch((error) => reply(res, error.status ?? 500, { error: error.message }));
  } else if (url.pathname === '/api/roster' && req.method === 'GET') {
    if (!current) await refresh();
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(message()));
  } else if (url.pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    clients.add(res);
    if (current || lastError) res.write(`data: ${JSON.stringify(message())}\n\n`);
    if (dev && current) noteStandings(current.fleets).catch(() => {});
    // A ping the page can see, so it can tell a quiet connection from a
    // dead one (a comment line would keep the connection open but never
    // reach the page).
    const keepalive = setInterval(() => res.write('event: ping\ndata: 1\n\n'), KEEPALIVE_MS);
    req.on('close', () => {
      clearInterval(keepalive);
      clients.delete(res);
    });
  } else if (url.pathname.startsWith('/api/')) {
    res.writeHead(req.method === 'GET' ? 404 : 405).end();
  } else if (vite) {
    vite.middlewares(req, res, () => res.writeHead(404).end());
  } else if (req.method === 'GET') {
    await serveBuilt(url, res);
  } else {
    res.writeHead(405).end();
  }
});

if (dev) {
  // Vite serves web/ and pushes saved changes to open pages over a websocket
  // on this same server, so React swaps the changed parts in place.
  const { createServer } = await import('vite');
  const { pageConfig } = await import('./vite-config.mjs');
  vite = await createServer({
    ...pageConfig,
    appType: 'spa',
    server: { middlewareMode: true, hmr: { server } },
  });
  // The page's data comes from overlord.sh and layout.jq: refresh when they change.
  watch(scripts, (event, name) => {
    if (name === 'overlord.sh' || name === 'layout.jq') schedule();
  });
} else if (!existsSync(path.join(built, 'index.html'))) {
  console.error(`no built page in ${built}: run npm run build in scripts/board`);
  process.exit(1);
}

// A question shows as soon as its hook has it, and goes once it's answered.
await makeQuestionsDir(questionsDir());
watch(questionsDir(), () => {
  questionChanges += 1;
  schedule();
});

// A job shows as soon as it's made or changed, here or by the overlord.
await mkdir(jobsDir(), { recursive: true, mode: 0o700 });
watch(jobsDir(), jobsChanged);

// So does an email trigger, and what it has started.
if (config.emailTriggers.enabled) {
  await mkdir(triggersDir(), { recursive: true, mode: 0o700 });
  await readTriggers();
  watch(triggersDir(), triggersChanged);
}

server.listen(port, '127.0.0.1', () => {
  console.log(`Overlord Board (${dev ? 'dev' : 'stable'}) listening on http://127.0.0.1:${port}`);
  follow([]);
  follow(['--doc', 'herdr-app']);
  refresh();
  setInterval(refresh, SAFETY_REFRESH_MS);
  setInterval(wakeDue, WAKE_CHECK_MS);
  setInterval(runJobs, WAKE_CHECK_MS);
  setInterval(runTriggers, WAKE_CHECK_MS);
});
