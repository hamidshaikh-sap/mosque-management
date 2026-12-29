import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { eventDates, type EventRule } from './events.js';
import { localClockAt } from './local-time.js';
import { offerEndsAt, quietUntil } from './messages.js';

const rule = (o: Partial<EventRule>): EventRule => ({
  startDate: '2027-03-21',
  time: { time: '18:00' },
  minutes: 90,
  ...o,
});
const dates = (o: Partial<EventRule>) => {
  const result = eventDates(rule(o));
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.dates;
};
const problems = (o: Partial<EventRule>) => {
  const result = eventDates(rule(o));
  return result.ok ? [] : result.problems;
};

describe('dates of an event', () => {
  it('keeps the local time of a weekly class when the clocks change', () => {
    const spring = dates({ weeklyUntil: '2027-04-04' });
    expect(spring.map((d) => d.startsAt.instant)).toEqual([
      '2027-03-21T18:00:00Z',
      '2027-03-28T17:00:00Z',
      '2027-04-04T17:00:00Z',
    ]);
    expect(spring.map((d) => d.startsAt.local)).toEqual(['18:00', '18:00', '18:00']);
  });
  it('gives a single event one date', () => {
    expect(dates({})).toEqual([
      {
        date: '2027-03-21',
        startsAt: { instant: '2027-03-21T18:00:00Z', local: '18:00', offset: '+00:00' },
        endsAt: '2027-03-21T19:30:00.000Z',
      },
    ]);
  });
  it('leaves out the dates that were named', () => {
    expect(dates({ weeklyUntil: '2027-04-04', except: ['2027-03-28'] }).map((d) => d.date)).toEqual(
      ['2027-03-21', '2027-04-04'],
    );
  });
  it('names the one date on which the time does not exist', () => {
    expect(problems({ time: { time: '01:30' }, weeklyUntil: '2027-04-04' })).toEqual([
      {
        code: 'time',
        date: '2027-03-28',
        problem: { code: 'time_does_not_exist', time: '01:30' },
      },
    ]);
  });
  it('asks which one is meant when the time happens twice, and uses the answer only there', () => {
    const autumn = { startDate: '2027-10-24', weeklyUntil: '2027-11-07' };
    expect(problems({ ...autumn, time: { time: '01:30' } })).toMatchObject([
      { date: '2027-10-31', problem: { code: 'offset_required' } },
    ]);
    expect(
      dates({ ...autumn, time: { time: '01:30', offset: '+00:00' } }).map((d) => d.startsAt.offset),
    ).toEqual(['+01:00', '+00:00', '+00:00']);
  });
  it.each([
    [{ weeklyUntil: '2027-03-20' }, 'series_ends_first'],
    [{ weeklyUntil: '2029-03-21' }, 'series_too_long'],
    [{ weeklyUntil: '2027-04-04', except: ['2027-03-29'] }, 'not_in_series'],
    [{ except: ['2027-03-21'] }, 'nothing_left'],
  ])('refuses %j', (o, code) => {
    expect(problems(o)[0]?.code).toBe(code);
  });
});

describe('quiet hours', () => {
  const at = (iso: string) => Date.parse(iso);
  it.each([
    ['2027-07-09T20:00:00+01:00', null],
    ['2027-07-09T20:59:00+01:00', null],
    ['2027-07-09T21:00:00+01:00', '2027-07-10T08:00:00+01:00'],
    ['2027-07-10T00:30:00+01:00', '2027-07-10T08:00:00+01:00'],
    ['2027-07-10T07:59:00+01:00', '2027-07-10T08:00:00+01:00'],
    ['2027-07-10T08:00:00+01:00', null],
    // The night on which the clocks go forward is an hour shorter.
    ['2027-03-27T22:00:00+00:00', '2027-03-28T08:00:00+01:00'],
  ])('at %s they last until %s', (now, until) => {
    expect(quietUntil(at(now))).toBe(until && at(until));
  });
  it('never lets an offer run out during the night or after the start', () => {
    const night = at('2027-07-09T23:00:00+01:00');
    const later = at('2027-07-11T18:00:00+01:00');
    expect(offerEndsAt(night, 120, later)).toBe(at('2027-07-10T10:00:00+01:00'));
    expect(offerEndsAt(at('2027-07-09T12:00:00+01:00'), 120, later)).toBe(
      at('2027-07-09T14:00:00+01:00'),
    );
    expect(offerEndsAt(night, 120, at('2027-07-10T09:00:00+01:00'))).toBe(
      at('2027-07-10T09:00:00+01:00'),
    );
  });
  it('is quiet exactly when the local clock says so, all year', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: at('2027-01-01'), max: at('2028-01-01') }), (now) => {
        const until = quietUntil(now);
        if (until === null) return localClockAt(now) >= '08:00' && localClockAt(now) < '21:00';
        return until > now && until - now <= 12 * 3_600_000 && localClockAt(until) === '08:00';
      }),
    );
  });
});
