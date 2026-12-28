import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeRepeat, tidyRepeat } from './jobs.mjs';
import { fieldsOf, missingIn, repeatOf } from './web/src/schedule.js';

test("editing a job shows the schedule it has in the form's fields, and saving it unchanged keeps it", () => {
  for (const typed of ['weekdays at 9am', 'mon,thu at 9am,2:30pm', 'daily every 2h', 'every 90m 8am-6pm', 'weekends at 10:00', 'sat,sun every 30m', 'biweekly from 2027-01-08 at 9am,2pm', 'biweekly from 2027-01-08 every 2h 08:00-18:00']) {
    const kept = tidyRepeat(typed);
    assert.equal(repeatOf(fieldsOf(kept)), kept, typed);
    assert.equal(describeRepeat(kept), describeRepeat(typed));
  }
});

test("the form says what's missing: the days, the time, or one end of its hours", () => {
  const form = fieldsOf('weekdays at 09:00');
  assert.equal(missingIn(form), null);
  assert.match(missingIn({ ...form, days: 'some' }), /days/);
  assert.match(missingIn({ ...form, days: 'biweekly' }), /first day/);
  assert.match(missingIn({ ...form, times: [''] }), /time/);
  assert.match(missingIn({ ...form, how: 'every', from: '08:00' }), /both/);
});
