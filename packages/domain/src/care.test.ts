import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { callBy, callTimesProblem, safeToCall } from './care.js';

const STAFFED = { days: [1, 2, 3, 4, 5], from: '10:00', to: '16:00' };
const ms = (iso: string) => new Date(iso).getTime();
const iso = (t: number) => new Date(t).toISOString();
/** Monday 5 July 2027, 14:00 at the mosque. */
const MONDAY = ms('2027-07-05T14:00:00+01:00');

describe('the times a person can choose', () => {
  it.each([
    ['all of the staffed time', STAFFED, null],
    ['one hour exactly', { days: [3], from: '10:00', to: '11:00' }, null],
    ['a minute less than an hour', { days: [3], from: '10:00', to: '10:59' }, 'too_short'],
    ['backwards', { days: [3], from: '12:00', to: '11:00' }, 'too_short'],
    ['no day', { days: [], from: '10:00', to: '12:00' }, 'day_not_staffed'],
    ['a day when nobody is there', { days: [5, 6], from: '10:00', to: '12:00' }, 'day_not_staffed'],
    ['before somebody is there', { days: [3], from: '09:59', to: '12:00' }, 'outside_hours'],
    ['after they left', { days: [3], from: '14:00', to: '16:01' }, 'outside_hours'],
  ])('%s', (_name, safe, problem) => {
    expect(callTimesProblem(STAFFED, safe)).toBe(problem);
  });
});

describe('when the mosque aims to have called', () => {
  it('is the end of the safe time on the next staffed day', () => {
    const safe = { days: [1, 2, 3, 4, 5], from: '10:00', to: '12:00' };
    expect(iso(callBy(STAFFED, 1, safe, MONDAY))).toBe('2027-07-06T11:00:00.000Z');
  });
  it('waits for a day that suits the person', () => {
    const safe = { days: [1], from: '10:00', to: '12:00' };
    expect(iso(callBy(STAFFED, 1, safe, MONDAY))).toBe('2027-07-12T11:00:00.000Z');
  });
  it('does not count days when nobody is there', () => {
    const friday = ms('2027-07-09T15:59:00+01:00');
    expect(iso(callBy(STAFFED, 2, STAFFED, friday))).toBe('2027-07-13T15:00:00.000Z');
  });
  it('keeps the clock time when the clocks change', () => {
    const friday = ms('2027-10-29T12:00:00+01:00');
    expect(iso(callBy(STAFFED, 1, STAFFED, friday))).toBe('2027-11-01T16:00:00.000Z');
  });
  it('uses the date at the mosque just after midnight in summer', () => {
    // Still Monday in UTC, already Tuesday at the mosque.
    expect(iso(callBy(STAFFED, 1, STAFFED, ms('2027-07-05T23:30:00Z')))).toBe(
      '2027-07-07T15:00:00.000Z',
    );
  });
  it('is always later, safe and staffed', async () => {
    await fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 7 }), { minLength: 1 }),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 0, max: 366 * 86_400_000 }),
        (days, pick, replyDays, after) => {
          const staffed = { ...STAFFED, days };
          const safe = { days: [days[pick % days.length] ?? 1], from: '11:00', to: '13:00' };
          const now = ms('2027-01-01T00:00:00Z') + after;
          const by = callBy(staffed, replyDays, safe, now);
          expect(by).toBeGreaterThan(now);
          expect(safeToCall(safe, by - 60_000)).toEqual({ now: true, until: by });
        },
      ),
    );
  });
});

describe('whether a call is safe now', () => {
  const safe = { days: [1, 4], from: '13:00', to: '15:00' };
  it.each([
    ['the first minute', '2027-07-05T13:00:00+01:00', true, '2027-07-05T15:00:00+01:00'],
    ['the last minute', '2027-07-05T14:59:59+01:00', true, '2027-07-05T15:00:00+01:00'],
  ])('yes in %s', (_n, now, _safe, until) => {
    expect(safeToCall(safe, ms(now))).toEqual({ now: true, until: ms(until) });
  });
  it.each([
    ['earlier the same day', '2027-07-05T12:59:59+01:00', '2027-07-05'],
    ['at the end', '2027-07-05T15:00:00+01:00', '2027-07-08'],
    ['on another day', '2027-07-06T14:00:00+01:00', '2027-07-08'],
    ['after the last day of the week', '2027-07-08T15:00:00+01:00', '2027-07-12'],
  ])('no %s, and says when it next is', (_n, now, day) => {
    expect(safeToCall(safe, ms(now))).toEqual({
      now: false,
      from: ms(`${day}T13:00:00+01:00`),
      until: ms(`${day}T15:00:00+01:00`),
    });
  });
  it('waits a whole week when only one day is safe and it has just ended', () => {
    expect(safeToCall({ ...safe, days: [1] }, ms('2027-07-05T15:00:00+01:00'))).toMatchObject({
      now: false,
      from: ms('2027-07-12T13:00:00+01:00'),
    });
  });
});
