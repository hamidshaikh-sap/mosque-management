import { describe, expect, it } from 'vitest';
import { checkDay, type DayInput, type DayIssueCode, type SlotInput } from './slots.js';
import { FRIDAY, fridayInput, ordinaryInput } from './testing.js';

const errors = (i: DayInput) =>
  checkDay(i)
    .issues.filter((x) => x.severity === 'error')
    .map((x) => x.code);
const withSlot = (input: DayInput, ...slots: SlotInput[]): DayInput => ({
  ...input,
  slots: [...input.slots, ...slots],
});

describe('a valid Friday', () => {
  it('is accepted with two numbered sessions', () => {
    const { day, issues } = checkDay(fridayInput());
    expect(issues).toEqual([]);
    expect(day?.slots.map((s) => `${s.kind}.${s.seq}`)).toEqual([
      'fajr.1',
      'dhuhr.1',
      'jumuah.1',
      'jumuah.2',
      'asr.1',
      'maghrib.1',
      'isha.1',
    ]);
  });
  it('keeps khutbah and congregation as separate facts', () => {
    const second = checkDay(fridayInput()).day?.slots.find(
      (s) => s.kind === 'jumuah' && s.seq === 2,
    );
    expect([second?.adhan, second?.khutbah?.local, second?.congregation?.local]).toEqual([
      null,
      '14:15',
      '14:30',
    ]);
  });
});

describe('never infers a time', () => {
  it('leaves a missing congregation missing and warns the reviewer', () => {
    const { day, issues } = checkDay(
      ordinaryInput('2027-07-10', { asr: { kind: 'asr', seq: 1, adhan: { time: '17:30' } } }),
    );
    expect(day?.slots.find((s) => s.kind === 'asr')?.congregation).toBeNull();
    expect(issues).toMatchObject([
      { severity: 'warning', code: 'congregation_not_supplied', path: 'asr.1.congregation' },
    ]);
  });
  it('labels Eid and Taraweeh as prayer start, not iqamah, and refuses an adhan', () => {
    const eid = withSlot(
      { ...ordinaryInput('2027-07-10'), occasion: 'eid_al_adha' },
      { kind: 'eid', seq: 1, congregation: { time: '08:00' }, khutbah: { time: '08:15' } },
    );
    expect(checkDay(eid).day?.slots.find((s) => s.kind === 'eid')?.congregationLabel).toBe(
      'prayer_start',
    );
    const wrong = withSlot(
      { ...ordinaryInput('2027-07-10'), occasion: 'eid_al_adha' },
      { kind: 'eid', seq: 1, adhan: { time: '07:50' }, congregation: { time: '08:00' } },
    );
    expect(errors(wrong)).toContain('adhan_not_used');
  });
});

describe('must be refused', () => {
  const day = ordinaryInput('2027-07-10');
  const cases: [string, DayInput, DayIssueCode][] = [
    [
      'a duplicate session',
      withSlot(fridayInput(), { kind: 'jumuah', seq: 2, congregation: { time: '15:00' } }),
      'duplicate_slot',
    ],
    [
      'a numbering gap',
      withSlot(fridayInput(), { kind: 'jumuah', seq: 4, congregation: { time: '15:00' } }),
      'sequence_gap',
    ],
    [
      'Jumu’ah on a Saturday',
      withSlot(day, { kind: 'jumuah', seq: 1, congregation: { time: '13:30' } }),
      'jumuah_not_friday',
    ],
    [
      'a missing daily prayer',
      { ...day, slots: day.slots.filter((s) => s.kind !== 'asr') },
      'missing_daily_prayer',
    ],
    [
      'iqamah before adhan',
      ordinaryInput('2027-07-10', {
        asr: { kind: 'asr', seq: 1, adhan: { time: '18:30' }, congregation: { time: '17:30' } },
      }),
      'time_order',
    ],
    ['iqamah before khutbah', fridayInput('14:45', '14:30'), 'time_order'],
    ['sessions out of order', fridayInput('13:00', '13:10'), 'time_order'],
    [
      'Fajr after sunrise',
      ordinaryInput('2027-07-10', {
        fajr: { kind: 'fajr', seq: 1, congregation: { time: '05:00' } },
      }),
      'time_order',
    ],
    [
      'Asr before Dhuhr',
      ordinaryInput('2027-07-10', {
        asr: { kind: 'asr', seq: 1, congregation: { time: '13:00' } },
      }),
      'time_order',
    ],
    [
      'Eid without a confirmed Eid day',
      withSlot(day, { kind: 'eid', seq: 1, congregation: { time: '08:00' } }),
      'occasion_required',
    ],
    [
      'Taraweeh outside Ramadan',
      withSlot(day, { kind: 'taraweeh', seq: 1, congregation: { time: '23:15' } }),
      'occasion_required',
    ],
    [
      'Taraweeh before Isha',
      withSlot(
        { ...day, occasion: 'ramadan' },
        { kind: 'taraweeh', seq: 1, congregation: { time: '22:00' } },
      ),
      'time_order',
    ],
    [
      'the Eid sermon before the prayer',
      withSlot(
        { ...day, occasion: 'eid_al_fitr' },
        { kind: 'eid', seq: 1, khutbah: { time: '07:45' }, congregation: { time: '08:00' } },
      ),
      'time_order',
    ],
    [
      'times on a prayer that is not held',
      ordinaryInput('2027-07-10', {
        dhuhr: { kind: 'dhuhr', seq: 1, notHeld: true, congregation: { time: '13:30' } },
      }),
      'times_on_unheld_slot',
    ],
    [
      'a carried-over service from the wrong day',
      withSlot(day, {
        kind: 'isha',
        seq: 2,
        priorServiceDate: '2027-07-01',
        congregation: { time: '23:30' },
      }),
      'prior_service_date',
    ],
    ['an impossible date', { ...day, date: '2027-02-30' }, 'invalid_date'],
    ['another time zone', { ...day, zone: 'Europe/Paris' }, 'unsupported_zone'],
    [
      'a time skipped by the clock change',
      ordinaryInput('2027-03-28', {
        fajr: { kind: 'fajr', seq: 1, congregation: { time: '01:30' } },
      }),
      'time_does_not_exist',
    ],
    [
      'an ambiguous time',
      ordinaryInput('2027-10-31', {
        fajr: { kind: 'fajr', seq: 1, congregation: { time: '01:30' } },
      }),
      'offset_required',
    ],
  ];
  it.each(cases)('%s', (_name, input, code) => {
    expect(errors(input)).toContain(code);
    expect(checkDay(input).day).toBeNull();
  });
});

it('puts an Isha after midnight on its real civil day, linked to the evening before', () => {
  const input: DayInput = {
    ...ordinaryInput('2027-06-21'),
    slots: [
      { kind: 'isha', seq: 1, priorServiceDate: '2027-06-20', congregation: { time: '00:10' } },
      ...ordinaryInput('2027-06-21').slots.filter((s) => s.kind !== 'isha'),
    ],
  };
  const { day, issues } = checkDay(input);
  expect(issues).toEqual([]);
  expect(day?.slots[0]).toMatchObject({
    kind: 'isha',
    priorServiceDate: '2027-06-20',
    congregation: { local: '00:10', instant: '2027-06-20T23:10:00Z' },
  });
});

it('uses the Friday from the example, which really is a Friday', () => {
  expect(new Date(`${FRIDAY}T12:00:00Z`).getUTCDay()).toBe(5);
});

it('tells the reviewer when a Friday lists no Jumu’ah', () => {
  const codes = (date: string) => checkDay(ordinaryInput(date)).issues.map((i) => i.code);
  expect(codes('2027-07-09')).toEqual(['friday_without_jumuah']);
  expect(codes('2027-07-10')).toEqual([]);
});
