import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { diffDay, type DayInput, type SlotInput } from '@mosque/domain';
import { FRIDAY, fridayInput, mustResolve, ordinaryInput } from '@mosque/domain/testing';
import { describe, expect, it } from 'vitest';
import { DayCompare, SourceCompare } from '@/components/staff/day-compare';
import en from '../messages/en.json';

const read = (element: ReactElement) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: 'en',
      messages: en.messages,
      timeZone: 'UTC',
      children: element,
    }),
  )
    .replace(/<[^>]+>/g, '|')
    .replace(/[\u2066\u2069]/g, '')
    .replace(/\|+/g, '|');
const compare = (live: DayInput, day: DayInput) =>
  read(
    createElement(DayCompare, { live: mustResolve(live), day: mustResolve(day), compared: true }),
  );
const count = (text: string) => (text.match(/\|was |\|New\||Will be removed/g) ?? []).length;

const base = fridayInput();
const slot = (kind: string, seq: number, change: Partial<SlotInput>): DayInput => ({
  ...base,
  slots: base.slots.map((s) => (s.kind === kind && s.seq === seq ? { ...s, ...change } : s)),
});
const NIGHT = '2027-10-31';
const night = (offset: '+01:00' | '+00:00'): DayInput => {
  const day = ordinaryInput(NIGHT, {
    fajr: { kind: 'fajr', seq: 1, congregation: { time: '06:00' } },
    dhuhr: { kind: 'dhuhr', seq: 1, congregation: { time: '12:30' } },
    asr: { kind: 'asr', seq: 1, congregation: { time: '15:00' } },
    maghrib: { kind: 'maghrib', seq: 1, congregation: { time: '16:45' } },
    isha: { kind: 'isha', seq: 2, congregation: { time: '19:00' } },
  });
  return {
    ...day,
    sunrise: { time: '06:50' },
    slots: [
      ...day.slots,
      {
        kind: 'isha',
        seq: 1,
        priorServiceDate: '2027-10-30',
        congregation: { time: '01:30', offset },
      },
    ],
  };
};

describe('what a reviewer sees', () => {
  it.each<[string, DayInput, DayInput, string]>([
    ['a new sunrise', base, { ...base, sunrise: { time: '04:55' } }, 'was |04:50'],
    ['a sunrise that is gone', base, { ...base, sunrise: undefined }, 'was |04:50'],
    ['an occasion', base, { ...base, occasion: 'eid_al_adha' }, 'was Not given'],
    ['a Hijri date', { ...base, hijriLabel: '4 Safar 1449' }, base, 'was |4 Safar 1449'],
    ['an adhan', base, slot('asr', 1, { adhan: { time: '17:35' } }), 'was |17:30'],
    ['a khutbah', base, slot('jumuah', 1, { khutbah: { time: '13:10' } }), 'was |13:15'],
    ['an iqamah', base, slot('isha', 1, { congregation: { time: '23:05' } }), 'was |23:00'],
    ['a place', base, slot('jumuah', 2, { venue: 'Annexe' }), 'was |Main hall'],
    [
      'a prayer that is no longer held',
      base,
      slot('asr', 1, { notHeld: true, adhan: undefined, congregation: undefined }),
      'was |18:30',
    ],
    ['the other 01:30 on the October night', night('+01:00'), night('+00:00'), 'summer time'],
  ])('shows %s with the value it replaces', (_name, live, day, before) => {
    const changes = diffDay(mustResolve(live), mustResolve(day));
    expect(changes.length).toBeGreaterThan(0);
    const text = compare(live, day);
    expect(text).toContain(before);
    expect(count(text)).toBeGreaterThan(0);
  });

  it('marks a service that is new and one that would disappear', () => {
    const fewer = {
      ...base,
      slots: base.slots.filter((s) => !(s.kind === 'jumuah' && s.seq === 2)),
    };
    expect(compare(base, fewer)).toContain('Will be removed');
    expect(compare(fewer, base)).toContain('|New|');
  });

  it('marks nothing when nothing changes, and when there is nothing to compare with', () => {
    expect(count(compare(base, base))).toBe(0);
    const alone = read(
      createElement(DayCompare, { live: null, day: mustResolve(base), compared: false }),
    );
    expect(count(alone)).toBe(0);
    expect(alone).toContain('Not held');
  });

  it('shows a new source and an earlier end even when every time is the same', () => {
    const text = read(
      createElement(SourceCompare, {
        source: { reference: 'Printed notice', expiresAt: `${FRIDAY}T23:00:00Z` },
        changes: [
          { path: 'source.reference', kind: 'changed', before: 'July timetable', after: 'x' },
          {
            path: 'source.expiresAt',
            kind: 'changed',
            before: '2027-07-31T23:00:00.000Z',
            after: 'x',
          },
        ],
      }),
    );
    expect(text).toContain('was |July timetable');
    expect(text).toContain('Fri 9 Jul 2027');
    expect(text).toContain('was |Sat 31 Jul 2027');
  });
});
