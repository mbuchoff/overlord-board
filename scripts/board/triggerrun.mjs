// Watches the mail for the email triggers (triggers.mjs) and starts their
// fleets. The stable board calls tick() every half minute, and at once when a
// trigger changes; the mail is read every few minutes, and only while a trigger
// is on. An email is written to its trigger's runs before its fleet starts, so
// a board that restarts meanwhile never starts a second one for it.
//
// What it does goes through `deps`, so the tests need no mailbox or agents:
//   dir                    the triggers' folder
//   now()                  the time
//   emailsSince(ms)        the emails received since then (mail.mjs)
//   withoutJunk(emails)    the same without what's in Junk
//   containing(emails, text)  those with the text anywhere in them (mail.mjs)
//   start(trigger, email)  starts the fleet, gives its lead's address
//   tell(address, text)    sends that lead a message, or gives why it can't be sent yet
//   isOpen(run)            whether the fleet a run started is still open
//   log(text)
import { fleetOn, listTriggers, matches, readMailState, readTrigger, repeatFor, saveMailState, updateTrigger, withEmails } from './triggers.mjs';

export const READ_EVERY_MS = 5 * 60_000;
// Outlook's search can take a while to list a new email, so each look goes
// back over what the one before it covered.
const OVERLAP_MS = 30 * 60_000;
// After the Mac slept or the board was down, an older email is old news.
const LOOK_BACK_MS = 24 * 3_600_000;
const RETRY_MS = 60_000;
const TRIES = 3;

export function triggerRunner(deps) {
  const { dir, now } = deps;
  // Saves nothing when nothing changes: the board ticks again on each save.
  const setRun = (id, key, change) => updateTrigger(dir, id, (t) => {
    const same = (run) => run.email.key !== key || Object.entries(change).every(([name, value]) => run[name] === value);
    return t.runs.every(same) ? null : { runs: t.runs.map((run) => (run.email.key === key ? { ...run, ...change } : run)) };
  });
  // Emails whose fleet this board is starting right now.
  const mine = new Set();

  async function readMail(triggers) {
    const mail = await readMailState(dir);
    const from = now();
    if (from - mail.looked_at < READ_EVERY_MS) return;
    // Noted before it's done, so a board that keeps restarting doesn't keep reading.
    await saveMailState(dir, { ...mail, looked_at: from });
    try {
      const first = Math.min(...triggers.map((t) => t.since));
      const since = Math.max(first, (mail.through ?? first) - OVERLAP_MS, from - LOOK_BACK_MS);
      const known = new Set(triggers.flatMap((t) => t.runs.map((run) => `${t.id} ${run.email.key}`)));
      const found = (await deps.emailsSince(since)).filter((email) => triggers.some((t) => email.received >= t.since && matches(t, email) && !known.has(`${t.id} ${email.key}`)));
      const emails = await deps.withoutJunk(found);
      for (const trigger of emails.length ? triggers : []) {
        const { id } = trigger;
        // One that isn't found to have the text is looked up again until it's
        // out of the overlap: Outlook may not have indexed all of it yet.
        const its = await deps.containing(emails.filter((email) => matches(trigger, email) && !known.has(`${id} ${email.key}`)), trigger.contains);
        if (!its.length) continue;
        // Read again: it may have been paused or changed during the search.
        await updateTrigger(dir, id, (t) => (t.state === 'on' ? { runs: withEmails(t, its, { now: now(), isOpen: deps.isOpen }) } : null));
      }
      await saveMailState(dir, { looked_at: from, read_at: now(), through: from, error: null, fails: 0 });
    } catch (error) {
      deps.log(`couldn't read the mail: ${error.message}`);
      await saveMailState(dir, { ...mail, looked_at: from, error: error.message, fails: (mail.fails ?? 0) + 1 });
    }
  }

  async function start(trigger, run) {
    const { key } = run.email;
    const tries = (run.tries ?? 0) + 1;
    mine.add(key);
    try {
      await setRun(trigger.id, key, { result: 'starting', at: now(), tries });
      const address = await deps.start(trigger, run.email);
      await setRun(trigger.id, key, { result: 'started', at: now(), text: null, address });
      deps.log(`trigger "${trigger.name}": started ${address} on "${run.email.subject}"`);
    } catch (error) {
      deps.log(`trigger "${trigger.name}": couldn't start on "${run.email.subject}": ${error.message}`);
      await setRun(trigger.id, key, { result: 'failed', at: now(), text: `It couldn't start: ${error.message}${tries < TRIES ? ' Trying again soon.' : ''}` });
    } finally {
      mine.delete(key);
    }
  }

  // Send each email that came while its subject's fleet was open to that fleet,
  // all that wait for it at once.
  async function tellDue(id) {
    const trigger = await readTrigger(dir, id);
    if (trigger?.state !== 'on') return;
    const fleets = new Map();
    for (const { email } of trigger.runs.filter((run) => run.result === 'telling').reverse()) {
      const run = fleetOn(await readTrigger(dir, id), email, deps.isOpen);
      // It has closed since, so this email starts one, and later ones wait for that.
      if (!run) await setRun(id, email.key, { result: 'queued', text: null });
      else if (run.result === 'started') fleets.set(run.address, [...(fleets.get(run.address) ?? []), email]);
    }
    for (const [address, emails] of fleets) {
      let change;
      try {
        const wait = await deps.tell(address, repeatFor(trigger, emails));
        change = wait ? { text: wait } : { result: 'told', at: now(), text: 'Its fleet for this subject is still open, so it was sent there.', address };
        if (!wait) deps.log(`trigger "${trigger.name}": sent ${address} ${emails.length} more on "${emails[0].subject}"`);
      } catch (error) {
        deps.log(`trigger "${trigger.name}": couldn't tell ${address}: ${error.message}`);
        // Out of tries, or it would start a second fleet by itself.
        change = { result: 'failed', at: now(), tries: TRIES, text: `It couldn't be sent to its open fleet: ${error.message}` };
      }
      for (const { key } of emails) await setRun(id, key, change);
    }
  }

  async function startDue() {
    for (const { id } of await listTriggers(dir)) {
      await tellDue(id);
      // Oldest first, each read again: the user may have deleted it meanwhile.
      const due = (run) => run.result === 'queued' || (run.result === 'failed' && run.tries < TRIES && now() - run.at >= RETRY_MS);
      for (const { email: { key } } of ((await readTrigger(dir, id))?.runs ?? []).filter(due).reverse()) {
        const trigger = await readTrigger(dir, id);
        const run = trigger?.runs.find((r) => r.email.key === key);
        // Pausing it also stops what it was about to start by itself.
        if (run && due(run) && (trigger.state === 'on' || run.asked)) await start(trigger, run);
      }
      // The board stopped while starting it, so the fleet may or may not be up.
      const lost = (run) => run.result === 'starting' && !mine.has(run.email.key);
      if ((await readTrigger(dir, id))?.runs.some(lost)) {
        await updateTrigger(dir, id, (t) => ({ runs: t.runs.map((run) => (lost(run) ? { ...run, result: 'failed', tries: TRIES, text: "The board restarted while starting it: check whether its fleet is open." } : run)) }));
      }
    }
  }

  let ticking = false;
  let again = false;
  return async function tick() {
    if (ticking) {
      again = true;
      return;
    }
    ticking = true;
    try {
      do {
        again = false;
        await startDue();
        const on = (await listTriggers(dir)).filter((t) => t.state === 'on');
        if (on.length) {
          await readMail(on);
          await startDue();
        }
      } while (again);
    } finally {
      ticking = false;
    }
  };
}
