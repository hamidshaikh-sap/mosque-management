import { describe, expect, it } from 'vitest';
import { checkDay, diffDay, UK_ZONE, type DayInput } from '@mosque/domain';
import { FRIDAY, fridayInput, mustResolve, ordinaryInput } from '@mosque/domain/testing';
import { blankForm, copyForm, dayInput, formOf, rowPaths, tidyTime } from '@/lib/day-form';

const ramadanNight: DayInput = {
  date: '2027-02-20',
  zone: UK_ZONE,
  occasion: 'ramadan',
  hijriLabel: 'Confirmed by the committee',
  sunrise: { time: '07:05' },
  slots: [
    {
      kind: 'isha',
      seq: 1,
      congregation: { time: '00:10' },
      priorServiceDate: '2027-02-19',
    },
    { kind: 'fajr', seq: 1, adhan: { time: '05:20' }, congregation: { time: '05:50' } },
    { kind: 'dhuhr', seq: 1, congregation: { time: '13:00' }, venue: 'Annexe' },
    { kind: 'asr', seq: 1, congregation: { time: '15:30' } },
    { kind: 'maghrib', seq: 1, adhan: { time: '17:25' }, congregation: { time: '17:30' } },
    { kind: 'isha', seq: 2, congregation: { time: '19:30' } },
    { kind: 'taraweeh', seq: 1, congregation: { time: '19:50' } },
  ],
};
const eid: DayInput = {
  ...ordinaryInput('2027-03-10'),
  occasion: 'eid_al_fitr',
  slots: [
    ...ordinaryInput('2027-03-10').slots.map((s) =>
      s.kind === 'fajr' ? { ...s, congregation: { time: '04:30' } } : s,
    ),
    { kind: 'eid', seq: 1, congregation: { time: '08:00' }, khutbah: { time: '08:15' } },
    { kind: 'eid', seq: 2, congregation: { time: '09:30' } },
  ],
};
const clocksBack: DayInput = {
  ...ordinaryInput('2027-10-31', {
    fajr: { kind: 'fajr', seq: 1, adhan: { time: '01:30', offset: '+00:00' } },
  }),
};

describe('a day in the editor', () => {
  it.each([
    ['a Friday with two sessions', fridayInput()],
    ['an ordinary day', ordinaryInput('2027-07-10')],
    ['Ramadan with a prayer carried past midnight', ramadanNight],
    ['Eid with two sessions', eid],
    ['the night the clocks go back', clocksBack],
  ])('opens and saves %s without changing anything', (_, input) => {
    const day = mustResolve(input);
    const again = checkDay(dayInput(day.date, formOf(day)));
    expect(again.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(diffDay(day, again.day)).toEqual([]);
  });

  it('names the row that a problem belongs to, after sessions are added or removed', () => {
    const form = formOf(mustResolve(ramadanNight));
    expect(rowPaths(form)).toEqual([
      'isha.1',
      'fajr.1',
      'dhuhr.1',
      'asr.1',
      'maghrib.1',
      'isha.2',
      'taraweeh.1',
    ]);
    const friday = formOf(mustResolve(fridayInput()));
    friday.slots = friday.slots.filter((s) => s.kind !== 'jumuah' || s.congregation !== '13:30');
    expect(rowPaths(friday)).toContain('jumuah.1');
    expect(rowPaths(friday)).not.toContain('jumuah.2');
  });

  it('starts empty, and fills in no time and no "not held"', () => {
    const plain = dayInput('2027-07-10', blankForm('2027-07-10'));
    expect(plain.slots.map((s) => Object.keys(s).sort().join())).toEqual(
      Array.from({ length: 5 }, () => 'kind,seq'),
    );
    expect(blankForm(FRIDAY).slots.map((s) => s.kind)).toContain('jumuah');
    expect(blankForm('2027-07-10').slots.map((s) => s.kind)).not.toContain('jumuah');
  });

  it('drops the times of a prayer marked as not held', () => {
    const form = formOf(mustResolve(ordinaryInput('2027-07-10')));
    const dhuhr = form.slots.find((s) => s.kind === 'dhuhr');
    if (dhuhr) dhuhr.notHeld = true;
    const saved = dayInput('2027-07-10', form).slots.find((s) => s.kind === 'dhuhr');
    expect(saved).toEqual({ kind: 'dhuhr', seq: 1, notHeld: true });
  });

  it('keeps a mistyped time so the check can name it, and never drops it', () => {
    const form = blankForm('2027-07-10');
    if (form.slots[0]) form.slots[0].congregation = '4pm';
    const { issues } = checkDay(dayInput('2027-07-10', form));
    expect(issues).toContainEqual(
      expect.objectContaining({ code: 'invalid_time', path: 'fajr.1.congregation' }),
    );
  });
});

describe('copying another day', () => {
  it('leaves behind what belongs to that date alone', () => {
    const form = copyForm(mustResolve(ramadanNight), '2027-02-22');
    expect(form).toMatchObject({ occasion: '', hijriLabel: '' });
    expect(form.slots.map((s) => s.kind)).toEqual(['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']);
    expect(form.slots.at(-1)?.congregation).toBe('19:30');
  });
  it('takes no Jumu’ah to another weekday, and asks for one on a Friday', () => {
    const saturday = copyForm(mustResolve(fridayInput()), '2027-07-10');
    expect(saturday.slots.some((s) => s.kind === 'jumuah')).toBe(false);
    // Dhuhr was not held because of Jumu'ah. Whether it is held on a Saturday is for a person.
    expect(saturday.slots.find((s) => s.kind === 'dhuhr')).toMatchObject({
      notHeld: false,
      congregation: '',
    });
    const friday = copyForm(mustResolve(ordinaryInput('2027-07-15')), '2027-07-16');
    expect(friday.slots.find((s) => s.kind === 'jumuah')).toMatchObject({ congregation: '' });
  });
  it('takes no offset from the night the clocks go back', () => {
    const form = copyForm(mustResolve(clocksBack), '2027-11-01');
    expect(form.slots[0]?.adhan).toBe('01:30');
  });
});

describe('typing a time', () => {
  it.each([
    ['1315', '13:15'],
    ['9:05', '09:05'],
    ['905', '09:05'],
    [' 13.15 ', '13:15'],
    ['13:15', '13:15'],
    ['01:30+01:00', '01:30+01:00'],
    ['', ''],
    ['13', '13'],
    ['1:15pm', '1:15pm'],
    ['25:00', '25:00'],
  ])('reads %j as %j', (typed, kept) => expect(tidyTime(typed)).toBe(kept));
});
