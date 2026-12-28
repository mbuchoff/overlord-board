// Runs the scheduled jobs (jobs.mjs). The board calls tick() with each look at
// the fleets. A job that's due gets its message: typed into its conversation
// if that's open, else by opening it on the message. When the agent finishes,
// the run goes into the job's history, and a run with nothing for the user
// leaves no trace on the board: the job's own conversation closes until the
// next run, and an agent's own conversation isn't marked as new.
//
// What it does to agents goes through `deps`, so the tests need none:
//   dir                  the jobs' folder
//   now()                the time
//   overlord(args)       runs overlord.sh, gives what it printed
//   hc(args)             runs hc as the user's own shell would
//   facts(address)       `hc get --json` of a terminal
//   noteLead(facts)      what reopening that agent's conversation needs
//   finalLead(lead)      the same, with the settings it ended with
//   branch(job)          copies a conversation, gives the copy's session
//   log(text)
import { branchedLead, endOf, listJobs, nextOf, ownsChat, readJob, runMessage, updateJob } from './jobs.mjs';

const KEEP_RUNS = 50;
// A fleet just opened takes a few seconds to reach the board.
const OPENING_MS = 90_000;
// A failed start is tried again this much later, this many times in all.
const RETRY_MS = 600_000;
const TRIES = 3;
// An agent shows an error for a moment while it tries again by itself.
const ERROR_MS = 120_000;

const quietly = (state) => state === 'idle' || state === 'done';

// A job's agent on the board: { fleet, agent, lead }, or null. It's the one at
// the address it was last seen at, else the one with its conversation open, as
// after a restart or when the user reopened it. `notes` says which
// conversation each lead has (closed.mjs).
export function chatOnBoard(job, board, notes) {
  const fleets = board.fleets.filter((f) => !f.overlord);
  const noteOf = (fleet, agent) => notes[fleet.id]?.leads.find((l) => l.address === agent.address) ?? null;
  const { open, lead } = job.chat;
  for (const fleet of open ? fleets : []) {
    const agent = fleet.agents.find((a) => a.address === open.address && a.state !== 'gone');
    if (agent && (!open.tab || open.tab === fleet.id)) return { fleet, agent, lead: noteOf(fleet, agent) };
  }
  if (!lead?.session) return null;
  for (const fleet of fleets) {
    for (const agent of fleet.agents) {
      const note = noteOf(fleet, agent);
      if (note?.session === lead.session && agent.state !== 'gone') return { fleet, agent, lead: note };
    }
  }
  return null;
}

const firstLine = (text) => (text ?? '').split('\n').map((l) => l.replace(/[*_`#>]/g, '').trim()).find(Boolean)?.slice(0, 300) ?? '';

export function jobRunner(deps) {
  const { dir, now } = deps;
  const change = (id, how) => updateJob(dir, id, how);
  const branching = new Set();

  // A run is over: note it, then show it to the user or clear it away.
  async function end(job, found, { result, text }) {
    const { run } = job;
    const last = job.state === 'on' && job.next == null;
    const done = result === 'done' || last;
    const show = result !== 'quiet' || done || job.tell === 'always';
    const agent = found?.agent;
    // What the user hadn't read before this run stays new, though this run
    // had nothing to add. So does a chat whose tab they opened during it.
    let clear = agent && !show && !run.unseen;
    if (clear && ownsChat(job) && run.opened) {
      const facts = await deps.facts(agent.address).catch(() => null);
      clear = facts != null && facts.labels?.['herdr.seen'] == null;
    }
    await change(job.id, (j) => ({
      run: null,
      skipped: null,
      runs: [{ at: run.at, ended_at: now(), result, text }, ...j.runs].slice(0, KEEP_RUNS),
      ...(done && j.state === 'on' ? { state: 'finished', next: null } : {}),
      ...(clear ? { chat: ownsChat(job) ? { close: { turn: agent.turn } } : { quiet_turn: agent.turn } } : {}),
    }));
    deps.log(`job "${job.name}": ${result}: ${text}`);
    if (clear && !ownsChat(job)) await deps.hc(['label', agent.address, `herdr.seen=${agent.turn}`]);
    // News from a snoozed fleet would go unseen until it woke.
    if (show && found?.fleet.snooze) await deps.overlord(['wake', agent.address]);
  }

  // A run that couldn't start: try again soon, then give up on this one.
  async function failed(job, text) {
    deps.log(`job "${job.name}" couldn't start: ${text}`);
    await change(job.id, (j) => {
      const again = now() + RETRY_MS;
      const next = nextOf(j, now());
      if (j.state === 'on' && j.tries + 1 < TRIES && (next == null || again < next)) return { run: null, run_now: false, tries: j.tries + 1, next: again, waiting: `It couldn't start: ${text} Trying again soon.` };
      return {
        run: null,
        run_now: false,
        tries: 0,
        waiting: null,
        runs: [{ at: now(), ended_at: now(), result: 'failed', text: `It couldn't start: ${text}` }, ...j.runs].slice(0, KEEP_RUNS),
        ...(j.state === 'on' ? { next, ...(next == null ? { state: 'finished' } : {}) } : {}),
      };
    });
  }

  const wait = (job, why) => change(job.id, () => ({ waiting: why }));

  async function start(job, found, board) {
    const begin = (more) => change(job.id, (j) => {
      const at = now();
      return {
        run: { at, turn: 0, unseen: false, opened: false, report: null, ...more },
        run_now: false,
        waiting: null,
        ...(j.state === 'on' ? { next: nextOf(j, at) } : {}),
        chat: { close: null },
      };
    });
    if (found) {
      const { agent } = found;
      const facts = await deps.facts(agent.address);
      const state = facts.status?.state;
      if (state === 'blocked') return wait(job, 'Its chat is waiting on you.');
      // `background`: it finished its turn, and only a command still runs.
      if (state === 'working' && !agent.background) return wait(job, 'Its chat is busy: it runs once that finishes.');
      // Still starting up, as after a resume.
      if (!state) return undefined;
      const started = await begin({ turn: facts.turn ?? 0, unseen: agent.unseen === true });
      try {
        // '--': the message is never an option.
        await deps.hc(['send', agent.address, '--', runMessage(started)]);
        await change(job.id, () => ({ tries: 0 }));
      } catch (error) {
        await failed(started, `${error.message}.`);
      }
      return undefined;
    }
    const { lead } = job.chat;
    const suspended = lead && board.suspended.find((s) => s.leads.some((l) => l.session === lead.session));
    try {
      // Its fleet comes back whole; the next look sends the message.
      if (!suspended) await begin({ opened: true });
      const out = JSON.parse(await deps.overlord(suspended ? ['resume', suspended.id] : ['job', 'open', job.id, '--run']));
      const address = suspended ? out.leads[suspended.leads.findIndex((l) => l.session === lead.session)] : out.leads[0];
      await change(job.id, () => ({ tries: 0, chat: { open: { address, tab: null, at: now() } } }));
    } catch (error) {
      await failed(job, error.message);
    }
    return undefined;
  }

  // A run under way: has it finished, and did the next one come round?
  async function follow(job, found, asOf) {
    const { run } = job;
    if (asOf <= run.at) return;
    if (!found) {
      if (now() - run.at < OPENING_MS) return;
      await end(job, null, run.report ?? { result: 'stopped', text: 'Its chat closed before the run finished.' });
      return;
    }
    const { agent } = found;
    const answered = agent.turn > run.turn;
    if (quietly(agent.state) && (run.report ? answered || agent.background : answered && !agent.background)) {
      await end(job, found, run.report ?? { result: 'news', text: firstLine(agent.reply?.text ?? agent.latest) || 'It finished without saying how it went.' });
    } else if (agent.state === 'error' && now() - agent.since_ms > ERROR_MS) {
      await end(job, found, { result: 'failed', text: firstLine(agent.latest) || 'Its agent stopped with an error.' });
    } else if (job.run_now || (job.state === 'on' && job.next != null && job.next <= now())) {
      const why = agent.state === 'blocked' ? 'the last run was waiting on you' : 'the last run was still going';
      await change(job.id, (j) => ({ run_now: false, ...(j.next != null && j.next <= now() ? { skipped: { at: j.next, why }, next: nextOf(j, now()) } : {}) }));
    }
  }

  // Close the job's own conversation until its next run, unless the user or
  // the agent has gone on with it since it was due to close.
  async function close(job, found) {
    const { agent } = found;
    if (!quietly(agent.state) || agent.turn !== job.chat.close.turn) {
      await change(job.id, () => ({ chat: { close: null } }));
      return;
    }
    const lead = await deps.noteLead(await deps.facts(agent.address));
    await deps.overlord(['retire', agent.address, '--yes', '--only-fleet']);
    await change(job.id, () => ({ chat: { lead, open: null, close: null, closed_at: now(), was: agent.address } }));
  }

  // Copy the conversation a job branches from, once. It takes a minute or so
  // for a long one, so other jobs don't wait for it.
  function branch(job) {
    if (branching.has(job.id)) return;
    branching.add(job.id);
    deps.branch(job)
      .then((session) => change(job.id, (j) => ({ chat: { lead: branchedLead(j, session), prepare: null } })))
      .catch((error) => {
        // Its first run branches instead.
        deps.log(`job "${job.name}": couldn't branch ahead of its first run: ${error.message}`);
        return change(job.id, () => ({ chat: { prepare: null } }));
      })
      .finally(() => branching.delete(job.id));
  }

  // Note where a job's conversation is now. Gives the job and its agent.
  async function locate(job, board, notes, asOf) {
    const { chat } = job;
    if (chat.closed_at && asOf <= chat.closed_at) return { job, found: null, unknown: true };
    const found = chatOnBoard(job, board, notes);
    if (found) {
      const { fleet, agent, lead } = found;
      const moved = chat.open?.address !== agent.address;
      const kept = await change(job.id, (j) => ({
        priority: fleet.priority,
        // A reopened agent counts its turns from 0 again.
        ...(moved && j.run ? { run: { ...j.run, turn: 0 } } : {}),
        chat: {
          open: { address: agent.address, tab: fleet.id, at: moved || !j.chat.open ? now() : j.chat.open.at },
          ...(lead ? { lead: { ...lead, unseen: false } } : {}),
        },
      }));
      return { job: kept, found };
    }
    if (chat.open && now() - (chat.open.at ?? 0) > OPENING_MS) {
      const lead = chat.lead && await deps.finalLead(chat.lead);
      return { job: await change(job.id, () => ({ chat: { open: null, close: null, lead } })), found: null };
    }
    return { job, found: null, unknown: Boolean(chat.open) };
  }

  async function step(id, board, notes, asOf) {
    const listed = await readJob(dir, id);
    if (!listed) return;
    if (listed.chat.prepare) {
      branch(listed);
      return;
    }
    const { job, found, unknown } = await locate(listed, board, notes, asOf);
    if (!job) return;
    if (job.run) {
      await follow(job, found, asOf);
      return;
    }
    if (found && job.chat.close && ownsChat(job)) {
      await close(job, found);
      return;
    }
    const end = endOf(job.until);
    if (job.state === 'on' && !job.run_now && end != null && now() > end) {
      await change(id, () => ({ state: 'finished', next: null, waiting: null }));
      return;
    }
    // Just opened or closed: look again once the board has caught up.
    if (unknown) return;
    if (job.run_now || (job.state === 'on' && job.next != null && job.next <= now())) {
      // One run at a time in a conversation that several jobs write to.
      const others = (await listJobs(dir)).filter((j) => j.id !== id && j.run);
      if (found && others.some((j) => j.chat.open?.address === found.agent.address)) {
        await wait(job, 'Another job is running in its chat.');
        return;
      }
      await start(job, found, board);
    }
  }

  let ticking = false;
  // `board` is the latest look at the fleets, `notes` each lead's
  // conversation, and `asOf` when that look began: what a job did since isn't in it.
  return async function tick({ board, notes, asOf }) {
    if (ticking) return;
    ticking = true;
    try {
      for (const { id, name } of await listJobs(dir)) {
        await step(id, board, notes, asOf).catch((error) => deps.log(`job "${name}": ${error.message}`));
      }
    } finally {
      ticking = false;
    }
  };
}
