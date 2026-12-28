// A fleet's snooze lives in its tab name, as the user writes it by hand:
//
//   ...12/16, garden-24 - seed catalog    snoozed until the start of Dec 16
//   ...12/17 9:30am, spring planting      snoozed until then
//   ...2pm, spring planting               snoozed until the nearest 2 PM
//   ...plan - spring planting             snoozed until someone wakes it
//
// Dates carry no year and mean the nearest such date, past or future, so a
// date that has gone by is due. Times are the Mac's local time.
//
// Run directly, for overlord.sh:
//   node snooze.mjs name "<tab name>" <45m|3h|2d|YYYY-MM-DD [HH:MM]|never>
//   node snooze.mjs read "<tab name>"
//   node snooze.mjs rename "<tab name>" "<new name>"
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MARK = '...';
const DATED = /^\.\.\.\s*(?:(\d{1,2})\/(\d{1,2}))?\s*(?:(\d{1,2})(?::(\d{2}))?\s*([ap]m))?\s*,\s*(.+)$/i;
const SPAN = /^(\d+)\s*([mhd])$/;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/;
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 };

const nearest = (times, now) => times.reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a));

// { until: ms or null (until woken), name } for a snoozed fleet, else null.
export function readSnooze(tabName, now = Date.now()) {
  if (typeof tabName !== 'string' || !tabName.startsWith(MARK)) return null;
  const m = DATED.exec(tabName);
  if (m && (m[1] || m[3])) {
    const [, month, day, hour12, minute, meridiem, name] = m;
    const hour = hour12 ? (Number(hour12) % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0) : 0;
    const min = Number(minute || 0);
    const today = new Date(now);
    const candidates = month
      ? [-1, 0, 1].map((y) => new Date(today.getFullYear() + y, Number(month) - 1, Number(day), hour, min).getTime())
      : [-1, 0, 1].map((d) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + d, hour, min).getTime());
    return { until: nearest(candidates, now), name: name.trim() };
  }
  return { until: null, name: tabName.slice(MARK.length).trim() };
}

function clock(date) {
  const h = date.getHours();
  const m = date.getMinutes();
  if (h === 0 && m === 0) return '';
  return ` ${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

// The tab name for a fleet snoozed until `until` (null: until woken).
export function snoozedName(tabName, until, now = Date.now()) {
  const name = readSnooze(tabName, now)?.name ?? tabName;
  if (until == null) return `${MARK}${name}`;
  const date = new Date(until);
  return `${MARK}${date.getMonth() + 1}/${date.getDate()}${clock(date)}, ${name}`;
}

// The tab name for a fleet renamed to `name`. A snoozed one keeps its wake time.
export function renamedTab(tabName, name) {
  if (!readSnooze(tabName)) return name;
  const m = DATED.exec(tabName);
  if (m && (m[1] || m[3])) return `${tabName.slice(0, tabName.indexOf(',') + 1)} ${name}`;
  return `${MARK}${name}`;
}

// When to wake: a span from now (45m, 3h, 2d) or a local date and time.
export function wakeTime(spec, now = Date.now()) {
  const text = String(spec).trim();
  const span = SPAN.exec(text);
  const local = LOCAL.exec(text);
  let until;
  if (span) {
    // The tab name shows minutes, so round up to the next whole minute.
    until = Math.ceil((now + Number(span[1]) * UNIT_MS[span[2]]) / 60_000) * 60_000;
  } else if (local) {
    const [, y, mo, d, h, mi] = local;
    until = new Date(Number(y), Number(mo) - 1, Number(d), Number(h || 0), Number(mi || 0)).getTime();
  } else {
    throw new Error(`can't read the wake time "${text}": give 45m, 3h, 2d, or YYYY-MM-DD [HH:MM]`);
  }
  if (until <= now) throw new Error(`the wake time ${text} has passed`);
  return until;
}

// Compare resolved paths so this command also works through symlinks.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [command, tabName, spec] = process.argv.slice(2);
  // A tab with no name of its own (herdr shows its number) has the name "".
  const tab = tabName !== undefined;
  try {
    if (command === 'name' && tab && spec) {
      console.log(snoozedName(tabName, spec === 'never' ? null : wakeTime(spec)));
    } else if (command === 'rename' && tab && spec) {
      console.log(renamedTab(tabName, spec));
    } else if (command === 'read' && tab) {
      console.log(JSON.stringify(readSnooze(tabName)));
    } else {
      console.error('usage: node snooze.mjs name "<tab name>" <45m|3h|2d|YYYY-MM-DD [HH:MM]|never> | read "<tab name>" | rename "<tab name>" "<new name>"');
      process.exit(2);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
