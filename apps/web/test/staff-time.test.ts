import { describe, expect, it } from 'vitest';
import {
  dateText,
  endedMonths,
  endOfDate,
  lastDateBefore,
  momentOf,
  momentText,
  monthText,
  pickerValue,
} from '@/lib/staff-time';

describe('dates and times for staff', () => {
  it('writes dates in full and moments in UK time', () => {
    expect(dateText('2027-07-09')).toBe('Friday 9 July 2027');
    expect(momentText('2027-07-09T13:05:00Z')).toBe('14:05, Fri 9 Jul 2027');
    expect(momentText('2027-01-09T23:30:00Z')).toBe('23:30, Sat 9 Jan 2027');
    expect(momentText('2027-07-09T23:30:00Z')).toBe('00:30, Sat 10 Jul 2027');
  });
  it('ends access or a source when the chosen day is over, in summer and winter', () => {
    expect(endOfDate('2027-07-31')).toBe('2027-07-31T23:00:00.000Z');
    expect(endOfDate('2027-12-31')).toBe('2028-01-01T00:00:00.000Z');
    expect(endOfDate('2027-03-28')).toBe('2027-03-28T23:00:00.000Z');
    expect(endOfDate('2027-02-30')).toBeUndefined();
    for (const d of ['2027-07-31', '2027-12-31', '2027-10-31'])
      expect(lastDateBefore(endOfDate(d) ?? '')).toBe(d);
  });
  it('lists the last twelve months that are over in the UK', () => {
    // 1 July has begun at 23:00 UTC on 30 June, because of summer time.
    expect(endedMonths(Date.parse('2027-06-30T22:59:59Z'))[0]).toBe('2027-05');
    expect(endedMonths(Date.parse('2027-06-30T23:00:00Z'))[0]).toBe('2027-06');
    const months = endedMonths(Date.parse('2027-01-15T12:00:00Z'));
    expect([months[0], months[11], months.length]).toEqual(['2026-12', '2026-01', 12]);
    expect(monthText('2026-12')).toBe('December 2026');
  });
  it('reads the picker as UK time and refuses a time that is missing or happens twice', () => {
    expect(momentOf('2027-07-09T14:30')).toEqual({ instant: '2027-07-09T13:30:00Z' });
    expect(momentOf('')).toBeNull();
    expect(momentOf('2027-03-28T01:30')).toHaveProperty('problem');
    expect(momentOf('2027-10-31T01:30')).toHaveProperty('problem');
    expect(pickerValue(Date.parse('2027-07-09T13:30:00Z'))).toBe('2027-07-09T14:30');
  });
});
