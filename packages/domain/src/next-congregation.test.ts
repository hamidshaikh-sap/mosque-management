import { describe, expect, it } from 'vitest';
import { nextCongregation } from './next-congregation.js';
import { resolveLocalTime, UK_ZONE } from './local-time.js';
import { FRIDAY, fridayInput, mustResolve, ordinaryInput } from './testing.js';

const at = (date: string, time: string) => {
  const r = resolveLocalTime(date, { time });
  if (!r.ok) throw new Error('bad test time');
  return Date.parse(r.value.instant);
};
const revision7 = mustResolve(fridayInput('14:15', '14:30'));
const revision8 = mustResolve(fridayInput('14:30', '14:45'));
const saturday = mustResolve(ordinaryInput('2027-07-10'));
const next = (days: Parameters<typeof nextCongregation>[0], date: string, time: string) =>
  nextCongregation(days, at(date, time), UK_ZONE);

describe('the Friday correction', () => {
  it('shows 14:30 at 14:00 while revision 7 is live', () => {
    expect(next([revision7], FRIDAY, '14:00').next?.congregation?.local).toBe('14:30');
  });
  it('shows 14:45 at 14:00 once revision 8 is live', () => {
    expect(next([revision8], FRIDAY, '14:00').next).toMatchObject({
      kind: 'jumuah',
      seq: 2,
      congregation: { local: '14:45' },
    });
  });
  it('keeps the first session unchanged', () => {
    expect(next([revision8], FRIDAY, '13:00').next).toMatchObject({
      kind: 'jumuah',
      seq: 1,
      venue: 'Main hall',
      congregation: { local: '13:30' },
    });
  });
});

it('still shows a congregation at the minute it starts, then moves on', () => {
  expect(next([revision8], FRIDAY, '13:30').next?.seq).toBe(1);
  expect(next([revision8], FRIDAY, '13:31').next?.seq).toBe(2);
});
it('skips a prayer that is not held', () => {
  expect(next([revision8], FRIDAY, '12:00').next?.kind).toBe('jumuah');
});
it('rolls over to an approved tomorrow and names its date', () => {
  expect(next([revision8, saturday], FRIDAY, '23:30').next).toMatchObject({
    kind: 'fajr',
    date: '2027-07-10',
  });
});
it('does not guess tomorrow when it is not approved', () => {
  expect(next([revision8], FRIDAY, '23:30')).toMatchObject({
    next: null,
    reason: 'tomorrow_not_approved',
  });
});
it('does not guess today from another day', () => {
  expect(next([saturday], FRIDAY, '12:00')).toMatchObject({
    next: null,
    reason: 'today_not_approved',
  });
});
it('says so when an earlier service has no confirmed time', () => {
  const gap = mustResolve(
    ordinaryInput('2027-07-10', { asr: { kind: 'asr', seq: 1, adhan: { time: '17:30' } } }),
  );
  const result = next([gap], '2027-07-10', '14:00');
  expect(result.next?.kind).toBe('maghrib');
  expect(result.unconfirmedBefore.map((s) => s.kind)).toEqual(['asr']);
  expect(next([gap], '2027-07-10', '21:36').unconfirmedBefore).toEqual([]);
});
it('uses mosque time for a visitor whose device is elsewhere', () => {
  // 23:30 UTC on 9 July is already 10 July in London.
  expect(
    nextCongregation([revision8, saturday], Date.parse('2027-07-09T23:30:00Z'), UK_ZONE),
  ).toMatchObject({ reason: 'found', next: { date: '2027-07-10' } });
});
