// The schedule part of a job's form, as fields, and the text it stands for
// ("weekdays at 09:00", "daily every 2h 08:00-18:00", "biweekly from 2027-01-08
// at 09:00" for every other week), which the server reads
// (jobs.mjs) and puts in words.
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_CHOICES = [['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekends', 'Weekends'], ['some', 'Chosen days'], ['biweekly', 'Every other week']];
export const EVERY_CHOICES = [['5m', '5 minutes'], ['10m', '10 minutes'], ['15m', '15 minutes'], ['30m', '30 minutes'], ['1h', 'hour'], ['2h', '2 hours'], ['3h', '3 hours'], ['4h', '4 hours'], ['6h', '6 hours'], ['8h', '8 hours'], ['12h', '12 hours']];

const BLANK = { days: 'weekdays', some: [], first: '', how: 'at', times: ['09:00'], every: '1h', from: '', to: '' };

export function repeatOf({ days, some, first, how, times, every, from, to }) {
  const on = days === 'some' ? DAYS.filter((d) => some.includes(d)).join(',') : days === 'biweekly' ? `biweekly from ${first}` : days;
  if (how === 'at') return `${on} at ${times.filter(Boolean).join(',')}`.trim();
  return `${on} every ${every}${from && to ? ` ${from}-${to}` : ''}`.trim();
}

// What the form is missing, in its own words, or null. The server checks the rest.
export function missingIn({ days, some, first, how, times, from, to }) {
  if (days === 'some' && !some.length) return 'Choose the days it runs on.';
  if (days === 'biweekly' && !first) return 'Choose the first day it runs.';
  if (how === 'at' && !times.some(Boolean)) return 'Choose the time it runs at.';
  if (how === 'every' && Boolean(from) !== Boolean(to)) return 'Give both the start and the end of its hours, or neither.';
  return null;
}

// The fields for a schedule as the server keeps it.
export function fieldsOf(repeat) {
  const m = /^(\S+)(?: from (\S+))? (?:at (\S+)|every (\S+)(?: (\S+)-(\S+))?)$/.exec(repeat);
  if (!m) return BLANK;
  const named = DAY_CHOICES.some(([id]) => id === m[1]);
  return {
    ...BLANK,
    days: named ? m[1] : 'some',
    some: named ? [] : m[1].split(','),
    first: m[2] ?? '',
    ...(m[3] ? { how: 'at', times: m[3].split(',') } : { how: 'every', every: m[4], from: m[5] ?? '', to: m[6] ?? '' }),
  };
}
