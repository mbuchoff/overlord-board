// Tests for snooze.mjs: a fleet's snooze is written in its tab name.
// Run: node --test snooze.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readSnooze, renamedTab, snoozedName, wakeTime } from './snooze.mjs';

// Times are the Mac's local time, as the user reads them in the tab bar.
const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const now = at(2026, 12, 15, 10, 30);

test('a fleet named "...12/16, <name>" is snoozed until the start of Dec 16', () => {
  assert.deepEqual(readSnooze('...12/16, garden-24 - seed catalog', now), {
    until: at(2026, 12, 16),
    name: 'garden-24 - seed catalog',
  });
});

test('a fleet named with a date and a time is snoozed until that time', () => {
  assert.deepEqual(readSnooze('...12/17 9:30am, spring planting', now), { until: at(2026, 12, 17, 9, 30), name: 'spring planting' });
  assert.deepEqual(readSnooze('...12/17 2pm, spring planting', now), { until: at(2026, 12, 17, 14), name: 'spring planting' });
});

test('a fleet named with only a time is snoozed until the nearest such time', () => {
  assert.deepEqual(readSnooze('...2pm, spring planting', now), { until: at(2026, 12, 15, 14), name: 'spring planting' });
});

test('a date without a year means the nearest such date, so a date a month ago is already over', () => {
  assert.equal(readSnooze('...11/16, plan - seed labels', now).until, at(2026, 11, 16));
  assert.equal(readSnooze('...1/5, taxes', now).until, at(2027, 1, 5));
});

test('a fleet named "...<name>" with no date is snoozed until someone wakes it', () => {
  assert.deepEqual(readSnooze('...plan - spring planting', now), { until: null, name: 'plan - spring planting' });
});

test('a fleet whose name does not start with "..." is not snoozed', () => {
  assert.equal(readSnooze('garden-18 - watering schedule', now), null);
});

test('snoozing writes the wake date into the name, and the time only when it is not midnight', () => {
  assert.equal(snoozedName('spring planting', at(2026, 12, 17), now), '...12/17, spring planting');
  assert.equal(snoozedName('spring planting', at(2026, 12, 17, 9, 30), now), '...12/17 9:30am, spring planting');
  assert.equal(snoozedName('spring planting', at(2026, 12, 17, 14), now), '...12/17 2pm, spring planting');
  assert.equal(snoozedName('spring planting', null, now), '...spring planting');
});

test('snoozing a snoozed fleet replaces its old wake date', () => {
  assert.equal(snoozedName('...12/16, spring planting', at(2026, 12, 18), now), '...12/18, spring planting');
});

test('a snoozed name reads back as the same name and wake time', () => {
  for (const until of [at(2026, 12, 15, 23, 45), at(2027, 3, 1, 8), null]) {
    assert.deepEqual(readSnooze(snoozedName('plan - spring planting', until, now), now), { until, name: 'plan - spring planting' });
  }
});

test('a wake time is a span from now in minutes, hours or days, or a local date and time', () => {
  assert.equal(wakeTime('45m', now), now + 45 * 60_000);
  assert.equal(wakeTime('3h', now), now + 3 * 3_600_000);
  assert.equal(wakeTime('2d', now), now + 2 * 86_400_000);
  assert.equal(wakeTime('2026-12-17 09:00', now), at(2026, 12, 17, 9));
  assert.equal(wakeTime('2026-12-17', now), at(2026, 12, 17));
});

test('a wake time that cannot be read, or that has passed, is refused', () => {
  assert.throws(() => wakeTime('tomorrow', now), /wake time/);
  assert.throws(() => wakeTime('2026-12-14 09:00', now), /passed/);
});

test('a tab with no name of its own (herdr shows its number) can be renamed', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./snooze.mjs', import.meta.url)), 'rename', '', 'plan - herb labels'], { encoding: 'utf8' });
  assert.equal(run.stderr, '');
  assert.equal(run.stdout.trim(), 'plan - herb labels');
});

test('a new name for a snoozed tab keeps its wake time; an awake tab just takes the new name', () => {
  assert.equal(renamedTab('...12/18 9am, spring planting', 'spring planting map'), '...12/18 9am, spring planting map');
  assert.equal(renamedTab('...2pm, spring planting', 'spring planting map'), '...2pm, spring planting map');
  assert.equal(renamedTab('...plan - spring planting', 'spring planting map'), '...spring planting map');
  assert.equal(renamedTab('plan - spring planting', 'spring planting map'), 'spring planting map');
  // A name with a comma in it stays whole.
  assert.equal(renamedTab('...12/18, a, b', 'c'), '...12/18, c');
});
