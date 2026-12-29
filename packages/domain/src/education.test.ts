import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lessonDates } from './education.js';
import { addDays } from './local-time.js';

const rule = {
  firstDate: '2027-03-22', // Monday
  lastDate: '2027-04-04',
  weekdays: [1, 3, 7],
  time: { time: '17:00' },
  minutes: 90,
};
const dates = (over: Partial<Parameters<typeof lessonDates>[0]> = {}) => {
  const found = lessonDates({ ...rule, ...over });
  return found.ok ? found.dates.map((d) => d.date) : found.problems;
};

describe('the lessons of a class', () => {
  it('fall on its weekdays in order, at the same clock time across a clock change', () => {
    const found = lessonDates(rule);
    if (!found.ok) throw new Error('The class has lessons');
    expect(found.dates.map((d) => new Date(d.startsAt.instant).toISOString())).toEqual([
      '2027-03-22T17:00:00.000Z',
      '2027-03-24T17:00:00.000Z',
      '2027-03-28T16:00:00.000Z', // the clocks went forward that morning
      '2027-03-29T16:00:00.000Z',
      '2027-03-31T16:00:00.000Z',
      '2027-04-04T16:00:00.000Z',
    ]);
    expect(found.dates[0]?.endsAt).toBe('2027-03-22T18:30:00.000Z');
  });

  it('leave out holidays, and a holiday on another day is a mistake', () => {
    expect(dates({ except: ['2027-03-24', '2027-04-04'] })).toEqual([
      '2027-03-22',
      '2027-03-28',
      '2027-03-29',
      '2027-03-31',
    ]);
    for (const date of ['2027-03-23', '2027-04-05', '2027-03-15'])
      expect(dates({ except: [date] }), date).toEqual([{ code: 'not_in_series', date }]);
  });

  it('refuse a class that ends first, never meets, or is too long', () => {
    expect(dates({ lastDate: '2027-03-21' })).toEqual([{ code: 'series_ends_first' }]);
    expect(dates({ weekdays: [] })).toEqual([{ code: 'nothing_left' }]);
    expect(dates({ lastDate: '2027-03-23', weekdays: [5] })).toEqual([{ code: 'nothing_left' }]);
    expect(dates({ lastDate: '2027-03-22', except: ['2027-03-22'] })).toEqual([
      { code: 'nothing_left' },
    ]);
    expect(dates({ lastDate: '2029-03-22' })).toContainEqual(
      expect.objectContaining({ code: 'series_too_long' }),
    );
  });

  it('say which lesson falls in the hour the clocks skip', () => {
    expect(dates({ time: { time: '01:30' } })).toMatchObject([
      { code: 'time', date: '2027-03-28', problem: { code: 'time_does_not_exist' } },
    ]);
  });

  it('never repeat a date and never leave the term', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 300 }),
        fc.integer({ min: 0, max: 120 }),
        fc.uniqueArray(fc.integer({ min: 1, max: 7 }), { minLength: 1 }),
        (from, length, weekdays) => {
          const firstDate = addDays('2027-01-01', from);
          const lastDate = addDays(firstDate, length);
          const found = lessonDates({ ...rule, firstDate, lastDate, weekdays });
          if (!found.ok) return;
          const all = found.dates.map((d) => d.date);
          expect(new Set(all).size).toBe(all.length);
          expect([...all].sort()).toEqual(all);
          expect(all.every((d) => d >= firstDate && d <= lastDate)).toBe(true);
          const whole = Math.floor((length + 1) / 7) * weekdays.length;
          expect(all.length).toBeGreaterThanOrEqual(whole);
          expect(all.length).toBeLessThanOrEqual(whole + weekdays.length);
        },
      ),
    );
  });
});
