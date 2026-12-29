import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  addDays,
  endOfLocalDay,
  isLocalDate,
  localClockAt,
  localDateAt,
  resolveLocalTime,
  startOfLocalDay,
  weeklyDates,
} from './local-time.js';

describe('UK clock changes in 2027', () => {
  it('refuses 01:30 on 28 March because it does not exist', () => {
    expect(resolveLocalTime('2027-03-28', { time: '01:30' })).toEqual({
      ok: false,
      problem: { code: 'time_does_not_exist', time: '01:30' },
    });
  });
  it('refuses the missing time even when an offset is supplied', () => {
    expect(resolveLocalTime('2027-03-28', { time: '01:30', offset: '+00:00' }).ok).toBe(false);
  });
  it('asks which 01:30 is meant on 31 October', () => {
    expect(resolveLocalTime('2027-10-31', { time: '01:30' })).toEqual({
      ok: false,
      problem: { code: 'offset_required', time: '01:30', offsets: ['+01:00', '+00:00'] },
    });
  });
  it('keeps the chosen instant on 31 October', () => {
    const first = resolveLocalTime('2027-10-31', { time: '01:30', offset: '+01:00' });
    const second = resolveLocalTime('2027-10-31', { time: '01:30', offset: '+00:00' });
    expect(first.ok && first.value.instant).toBe('2027-10-31T00:30:00Z');
    expect(second.ok && second.value.instant).toBe('2027-10-31T01:30:00Z');
  });
  it('accepts the edges of both changes', () => {
    expect(resolveLocalTime('2027-03-28', { time: '00:59' }).ok).toBe(true);
    expect(resolveLocalTime('2027-03-28', { time: '02:00' }).ok).toBe(true);
    expect(resolveLocalTime('2027-10-31', { time: '00:59' }).ok).toBe(true);
    expect(resolveLocalTime('2027-10-31', { time: '02:00' }).ok).toBe(true);
  });
  it('knows those days are 23 and 25 hours long', () => {
    const hours = (d: string) => (endOfLocalDay(d) - startOfLocalDay(d)) / 3_600_000;
    expect([hours('2027-03-28'), hours('2027-10-31'), hours('2027-07-09')]).toEqual([23, 25, 24]);
  });
  it('keeps a weekly class at the same wall-clock time across the change', () => {
    const dates = weeklyDates('2027-03-20', '2027-04-05', 7);
    expect(dates).toEqual(['2027-03-21', '2027-03-28', '2027-04-04']);
    const utc = dates.map((d) => {
      const r = resolveLocalTime(d, { time: '10:00' });
      return r.ok && r.value.instant.slice(11, 16);
    });
    expect(utc).toEqual(['10:00', '09:00', '09:00']);
  });
});

describe('input that must be refused', () => {
  it.each(['24:00', '1:30', '13:60', '', '13.15', '13:15:00'])('time %j', (time) => {
    expect(resolveLocalTime('2027-07-09', { time }).ok).toBe(false);
  });
  it.each(['2027-02-29', '2027-13-01', '09/07/2027', '2027-7-9', ''])('date %j', (d) => {
    expect(isLocalDate(d)).toBe(false);
  });
  it('an offset that is wrong for the season', () => {
    const r = resolveLocalTime('2027-07-09', { time: '13:15', offset: '+00:00' });
    expect(r).toMatchObject({
      ok: false,
      problem: { code: 'offset_mismatch', allowed: ['+01:00'] },
    });
  });
});

it('every accepted time reads back as the same local date and time', async () => {
  await fc.assert(
    fc.property(fc.integer({ min: 0, max: 1500 }), fc.integer({ min: 0, max: 1439 }), (d, m) => {
      const date = addDays('2026-01-01', d);
      const time = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const r = resolveLocalTime(date, { time });
      if (!r.ok) return ['time_does_not_exist', 'offset_required'].includes(r.problem.code);
      const at = Date.parse(r.value.instant);
      return localDateAt(at) === date && localClockAt(at) === time;
    }),
    { numRuns: 500 },
  );
});
