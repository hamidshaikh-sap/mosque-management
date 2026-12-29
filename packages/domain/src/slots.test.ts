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

describe('order when sunrise or an iqamah is not known', () => {
  const DATE = '2027-07-10';
  it('Eid is after Fajr even without a sunrise', () => {
    const day = (time: string): DayInput => ({
      ...withSlot(ordinaryInput(DATE), { kind: 'eid', seq: 1, congregation: { time } }),
      occasion: 'eid_al_adha',
      sunrise: undefined,
    });
    expect(errors(day('04:00'))).toEqual(['time_order']);
    expect(errors(day('08:00'))).toEqual([]);
  });
  it('Taraweeh is after Isha’s adhan, or after Maghrib when Isha has no time', () => {
    const day = (time: string, isha: SlotInput): DayInput => ({
      ...withSlot(ordinaryInput(DATE, { isha }), {
        kind: 'taraweeh',
        seq: 1,
        congregation: { time },
      }),
      occasion: 'ramadan',
    });
    const adhan = { kind: 'isha' as const, seq: 1, adhan: { time: '22:45' } };
    expect(errors(day('22:44', adhan))).toEqual(['time_order']);
    expect(errors(day('22:45', adhan))).toEqual([]);
    const none = { kind: 'isha' as const, seq: 1 };
    expect(errors(day('21:34', none))).toEqual(['time_order']);
    expect(errors(day('21:36', none))).toEqual([]);
  });
});

describe('a time typed on a 12-hour clock', () => {
  const DATE = '2027-07-10';
  it.each([
    ['dhuhr', '1:30'],
    ['asr', '6:30'],
    ['maghrib', '9:35'],
    ['isha', '10:59'],
  ] as const)('%s at %s is refused even when nothing else is known', (kind, time) => {
    const base = ordinaryInput(DATE);
    const input = {
      ...base,
      sunrise: undefined,
      slots: base.slots.map((s) =>
        s.kind === kind
          ? { kind, seq: 1, congregation: { time: time.padStart(5, '0') } }
          : { kind: s.kind, seq: 1, notHeld: true },
      ),
    };
    expect(errors(input)).toEqual(['morning_time']);
  });
  it('leaves an early winter Dhuhr and Jumu’ah alone', () => {
    const dhuhr = { kind: 'dhuhr' as const, seq: 1, congregation: { time: '11:45' } };
    expect(errors(ordinaryInput(DATE, { dhuhr }))).toEqual([]);
  });
});

describe('a carried-over service', () => {
  const DATE = '2027-07-10';
  const last = (slot: Partial<SlotInput>): SlotInput => ({
    kind: 'taraweeh',
    seq: 1,
    priorServiceDate: '2027-07-09',
    ...slot,
  });
  const ramadan = { ...ordinaryInput(DATE), occasion: 'ramadan' as const };
  it('is Isha or Taraweeh and ends before Fajr begins', () => {
    expect(errors(withSlot(ramadan, last({ congregation: { time: '00:30' } })))).toEqual([]);
    expect(errors(withSlot(ramadan, last({ congregation: { time: '03:11' } })))).toEqual([]);
    expect(errors(withSlot(ramadan, last({ congregation: { time: '03:12' } })))).toEqual([
      'time_order',
    ]);
  });
  it.each(['fajr', 'dhuhr', 'asr', 'maghrib'] as const)('is never %s', (kind) => {
    const slot = last({ kind, congregation: { time: '00:30' } });
    expect(errors(ordinaryInput(DATE, { [kind]: slot }))).toContain('prior_service_date');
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
    [
      'a khutbah on a daily prayer',
      ordinaryInput('2027-07-10', {
        dhuhr: {
          kind: 'dhuhr',
          seq: 1,
          khutbah: { time: '13:15' },
          congregation: { time: '13:30' },
        },
      }),
      'khutbah_not_used',
    ],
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
  // Tonight's Isha may also start after midnight, so its absence is a question, not a refusal.
  expect(issues).toMatchObject([
    { severity: 'warning', code: 'missing_daily_prayer', path: 'isha' },
  ]);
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
