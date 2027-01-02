// Suspending a fleet closes it and keeps what's needed to bring it back: for
// each lead, the conversation to resume (a Claude or Codex session) and how
// to start it. Resuming opens the fleet again in a new tab, under its old
// name and at its old priority, on the same conversations. Its workers and
// anything else it left running aren't brought back.
//
// Each suspended fleet is a file in ~/.local/share/robot-overlord/suspended,
// named after its old tab id. It holds no environment and no secrets.
//
// Run directly, for overlord.sh:
//   node suspend.mjs save <tab id> "<tab name>" <priority> <wake|never> [recovery JSON]
//       with the leads' `hc get --json` facts as a JSON array on stdin
//   node suspend.mjs show <id or name> | exact <id> [--if-present] | lockfile <id>
//   node suspend.mjs resumable <id> [--wake] | recovery <id> <JSON or null> | remove <id> | list
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { open, readdir, readFile, rename, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readSnooze, wakeTime } from './snooze.mjs';
import { readTail, sessionOf } from './transcript.mjs';

export const suspendedDir = () => process.env.OVERLORD_SUSPENDED_DIR
  || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'robot-overlord', 'suspended');

// The permission mode, effort and model a Claude session last used, from the
// end of its transcript: each null if it isn't recorded there.
export function claudeSettings(tail) {
  const settings = { permissionMode: null, effort: null, model: null };
  for (const text of tail.split('\n')) {
    let entry;
    try {
      entry = JSON.parse(text);
    } catch {
      continue;
    }
    if (!entry || entry.isSidechain) continue;
    if (entry.type === 'user' && entry.permissionMode) settings.permissionMode = entry.permissionMode;
    if (entry.type === 'assistant') {
      if (entry.effort) settings.effort = entry.effort;
      if (entry.requestedModel) settings.model = entry.requestedModel;
    }
  }
  return settings;
}

// The command that resumes a Claude session as it was.
export function claudeArgs(session, { permissionMode, effort, model }) {
  const args = ['claude', '--resume', session];
  if (permissionMode === 'bypassPermissions') args.push('--dangerously-skip-permissions');
  else if (permissionMode) args.push('--permission-mode', permissionMode);
  if (effort) args.push('--effort', effort);
  if (model) args.push('--model', model);
  return args;
}

const CODEX_VALUE_FLAGS = new Set(['-c', '--config', '-m', '--model', '-p', '--profile', '-s', '--sandbox', '-a', '--ask-for-approval', '--enable', '--disable', '--add-dir']);
const CODEX_FLAGS = new Set(['--dangerously-bypass-approvals-and-sandbox', '--full-auto', '--no-daemon', '--search', '--oss', '--no-alt-screen', '--approve-for-me', '--dangerously-bypass-hook-trust']);

// The command that resumes a Codex session with the options its agent was
// started with (`argv`, as hc reports it), leaving out its first prompt.
export function codexArgs(argv, session) {
  const rest = argv.slice(1);
  if (rest[0] === 'resume') rest.splice(0, 2);
  const kept = [];
  for (let i = 0; i < rest.length; i++) {
    if (CODEX_FLAGS.has(rest[i])) kept.push(rest[i]);
    else if (CODEX_VALUE_FLAGS.has(rest[i]) && i + 1 < rest.length) kept.push(rest[i], rest[++i]);
    else if (/^--[a-z-]+=/.test(rest[i]) && CODEX_VALUE_FLAGS.has(rest[i].split('=')[0])) kept.push(rest[i]);
  }
  return ['codex', 'resume', session, ...kept];
}

// The command reopening a lead, run without permission prompts ("yolo"), as
// the user wants every agent the overlord opens: Claude skips them, Codex
// bypasses approvals and the sandbox. Other options stay.
export function yoloArgs(argv) {
  const [app, verb, session, ...rest] = argv;
  const drop = app === 'claude'
    ? { flags: new Set(['--dangerously-skip-permissions']), valued: new Set(['--permission-mode']) }
    : { flags: new Set(['--dangerously-bypass-approvals-and-sandbox', '--full-auto']), valued: new Set(['-a', '--ask-for-approval', '-s', '--sandbox']) };
  const kept = [];
  for (let i = 0; i < rest.length; i++) {
    if (drop.flags.has(rest[i]) || drop.flags.has(rest[i].split('=')[0])) continue;
    if (drop.valued.has(rest[i])) {
      i++;
      continue;
    }
    if (drop.valued.has(rest[i].split('=')[0])) continue;
    kept.push(rest[i]);
  }
  const yolo = app === 'claude' ? '--dangerously-skip-permissions' : '--dangerously-bypass-approvals-and-sandbox';
  return [app, verb, session, yolo, ...kept];
}

// The first line of a file, up to 1 MB.
async function firstLine(file) {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const text = buffer.subarray(0, bytesRead).toString('utf8');
    return text.slice(0, text.indexOf('\n') >= 0 ? text.indexOf('\n') : text.length);
  } finally {
    await handle.close();
  }
}

// The Codex session of an agent running in `cwd` since `startedMs`: of the
// sessions begun in that folder after it started, the one written to last.
// Codex keeps them in <codex home>/sessions/<year>/<month>/<day>/rollout-*.jsonl.
export async function codexSession(codexHome, cwd, startedMs) {
  const root = path.join(codexHome, 'sessions');
  const since = new Date(startedMs - 86_400_000);
  const sinceDay = `${since.getFullYear()}/${String(since.getMonth() + 1).padStart(2, '0')}/${String(since.getDate()).padStart(2, '0')}`;
  let best = null;
  for (const year of await readdir(root).catch(() => [])) {
    for (const month of await readdir(path.join(root, year)).catch(() => [])) {
      for (const day of await readdir(path.join(root, year, month)).catch(() => [])) {
        if (`${year}/${month}/${day}` < sinceDay) continue;
        const dir = path.join(root, year, month, day);
        for (const name of await readdir(dir).catch(() => [])) {
          if (!name.startsWith('rollout-') || !name.endsWith('.jsonl')) continue;
          const file = path.join(dir, name);
          const meta = await firstLine(file).then(JSON.parse, () => null);
          const began = Date.parse(meta?.payload?.timestamp);
          if (meta?.payload?.cwd !== cwd || !(began >= startedMs - 10_000)) continue;
          const { mtimeMs } = await stat(file);
          if (!best || mtimeMs > best.mtimeMs) best = { id: meta.payload.id, mtimeMs };
        }
      }
    }
  }
  return best?.id ?? null;
}

// How long ago a process started, from ps's elapsed time ([[dd-]hh:]mm:ss).
function startedAt(pid) {
  return new Promise((resolve, reject) => {
    execFile('ps', ['-o', 'etime=', '-p', String(pid)], (error, stdout) => {
      if (error) return reject(new Error(`process ${pid} isn't running`));
      const [days, clock] = stdout.trim().includes('-') ? stdout.trim().split('-') : ['0', stdout.trim()];
      const parts = clock.split(':').map(Number).reverse();
      const seconds = (parts[0] || 0) + (parts[1] || 0) * 60 + (parts[2] || 0) * 3600 + Number(days) * 86400;
      resolve(Date.now() - seconds * 1000);
    });
  });
}

// What's needed to resume one lead, from its `hc get --json` facts. Throws,
// saying why, for a lead that can't be resumed.
export async function leadRecord(facts) {
  const app = facts.status?.app;
  const pid = facts.foreground?.pid;
  // unseen: its answer was still new to the user, so it stays new once resumed.
  // urgent: the user marked its fleet urgent, so it still is once resumed.
  const base = { address: facts.address, app, name: facts.name ?? null, unseen: facts.unseen === true, urgent: facts.labels?.['overlord.urgent'] != null };
  if (app === 'claude-code' && pid) {
    const session = await sessionOf(pid).catch(() => null);
    if (!session?.sessionId) throw new Error(`${facts.address}: can't find its Claude session, so it couldn't be resumed`);
    const settings = session.file ? claudeSettings(await readTail(session.file)) : claudeSettings('');
    return { ...base, cwd: session.cwd, session: session.sessionId, argv: claudeArgs(session.sessionId, settings) };
  }
  if (app === 'codex' && pid) {
    const cwd = facts.foreground.cwd ?? facts.cwd;
    const session = await codexSession(path.join(os.homedir(), '.codex'), cwd, await startedAt(pid));
    if (!session) throw new Error(`${facts.address}: can't find its Codex session, so it couldn't be resumed`);
    return { ...base, cwd, session, argv: codexArgs(facts.foreground.argv ?? ['codex'], session) };
  }
  throw new Error(`${facts.address} is ${app ? `a ${app} program` : 'not an agent'}: only Claude and Codex leads can be suspended and resumed`);
}

// Keep a suspended fleet. Its name loses any snooze mark.
export async function saveSuspended(dir, { id, name, priority, wake, leads, recovery }, now = Date.now()) {
  return writeSuspended(dir, { version: 1, id, name: readSnooze(name)?.name ?? name, priority, wake, suspended_at: now, leads,
    ...(recovery && { recovery }) });
}

async function writeSuspended(dir, record) {
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${record.id}.json`);
  await writeFile(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  await rename(`${file}.tmp`, file);
  return record;
}

// Every suspended fleet, oldest first.
export async function listSuspended(dir) {
  const names = await readdir(dir).catch(() => []);
  const records = await Promise.all(names.filter((n) => n.endsWith('.json')).map((n) => readFile(path.join(dir, n), 'utf8').then(JSON.parse, () => null)));
  return records.filter(Boolean).sort((a, b) => a.suspended_at - b.suspended_at);
}

export async function removeSuspended(dir, id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`not a suspended fleet's id: ${id}`);
  await rm(path.join(dir, `${id}.json`), { force: true });
}

// The Claude leads whose conversation a running agent has open, with that
// agent's pid. Two agents writing one conversation would garble it.
export async function openElsewhere(claudeHome, record) {
  const sessions = new Set(record.leads.filter((l) => l.app === 'claude-code').map((l) => l.session));
  const open = [];
  for (const name of await readdir(path.join(claudeHome, 'sessions')).catch(() => [])) {
    const session = await readFile(path.join(claudeHome, 'sessions', name), 'utf8').then(JSON.parse, () => null);
    if (!sessions.has(session?.sessionId) || !running(session.pid)) continue;
    const lead = record.leads.find((l) => l.session === session.sessionId);
    open.push({ address: lead.address, pid: session.pid });
  }
  return open;
}

function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// A fleet's record ready to reopen: each lead runs without permission
// prompts. Refused, with exit code 4, while a Claude lead's conversation is
// open in a running agent.
export async function resumable(record, { waking = false, now = Date.now() } = {}) {
  if (waking && (record.wake == null || record.wake > now)) throw new Error('That fleet is not due to wake.');
  const open = await openElsewhere(path.join(os.homedir(), '.claude'), record);
  if (open.length) {
    const error = new Error(`${open.map((o) => `${o.address}'s conversation is open in a running agent (pid ${o.pid})`).join('; ')}: end that agent first`);
    error.exitCode = 4;
    throw error;
  }
  return {
    ...record,
    ...(waking && { wake_id: randomUUID() }),
    leads: record.leads.map((lead) => ({
      ...lead,
      ...(waking && { unseen: true }),
      argv: yoloArgs(lead.argv),
    })),
  };
}

// A suspended fleet by its id or its name.
export async function findSuspended(dir, key) {
  return (await listSuspended(dir)).find((r) => r.id === key || r.name === key) ?? null;
}

async function exactSuspended(dir, id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`not a suspended fleet's id: ${id}`);
  try {
    const record = JSON.parse(await readFile(path.join(dir, `${id}.json`), 'utf8'));
    if (record?.id !== id || !Array.isArray(record.leads) || record.leads.length === 0) {
      throw new Error(`invalid suspension record for ${id}`);
    }
    return record;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const missing = new Error(`no suspended fleet ${id}`);
    missing.exitCode = 3;
    throw missing;
  }
}

async function stdinJson() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return JSON.parse(text);
}

// Compare resolved paths so this command also works through symlinks.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [command, ...args] = process.argv.slice(2);
  const dir = suspendedDir();
  try {
    if (command === 'save' && (args.length === 4 || args.length === 5)) {
      const [id, name, priority, spec, recovery] = args;
      const leads = await Promise.all((await stdinJson()).map(leadRecord));
      if (!leads.length) throw new Error('that fleet has no lead to resume');
      const wake = spec === 'never' ? null : wakeTime(spec);
      console.log(JSON.stringify(await saveSuspended(dir, { id, name, priority: Number(priority), wake, leads,
        recovery: recovery && JSON.parse(recovery) })));
    } else if (command === 'show' && args.length === 1) {
      const record = await findSuspended(dir, args[0]);
      if (!record) {
        console.error(`no suspended fleet ${args[0]}`);
        process.exit(3);
      }
      console.log(JSON.stringify(record));
    } else if (command === 'lockfile' && args.length === 1) {
      const [id] = args;
      if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`not a suspended fleet's id: ${id}`);
      await mkdir(dir, { recursive: true });
      console.log(path.join(dir, `${id}.lock`));
    } else if (command === 'exact' && (args.length === 1 || (args.length === 2 && args[1] === '--if-present'))) {
      try {
        console.log(JSON.stringify(await exactSuspended(dir, args[0])));
      } catch (error) {
        if (error.exitCode !== 3 || args[1] !== '--if-present') throw error;
        process.exitCode = 3;
      }
    } else if (command === 'recovery' && args.length === 2) {
      const { recovery: previous, ...record } = await exactSuspended(dir, args[0]);
      const recovery = JSON.parse(args[1]);
      await writeSuspended(dir, recovery ? { ...record, recovery } : record);
    } else if (command === 'resumable' && (args.length === 1 || (args.length === 2 && args[1] === '--wake'))) {
      const record = await exactSuspended(dir, args[0]);
      console.log(JSON.stringify(await resumable(record, { waking: args[1] === '--wake' })));
    } else if (command === 'remove' && args.length === 1) {
      await removeSuspended(dir, args[0]);
    } else if (command === 'list') {
      console.log(JSON.stringify(await listSuspended(dir)));
    } else {
      console.error('usage: node suspend.mjs save <id> "<name>" <priority> <wake|never> [recovery JSON]\n' +
        '       node suspend.mjs show <id or name> | exact <id> [--if-present] | lockfile <id>\n' +
        '       node suspend.mjs resumable <id> [--wake] | recovery <id> <JSON or null> | remove <id> | list');
      process.exit(2);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(error.exitCode ?? 1);
  }
}
