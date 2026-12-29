import type { DayInput, ResolvedDay, SlotInput } from './slots.js';
import { checkDay } from './slots.js';
import { UK_ZONE } from './local-time.js';

/**
 * Fictional times for tests and local seeds. None of these is a real timetable.
 * Friday 9 July 2027 follows the blueprint's "second session moves" example.
 */
export const FRIDAY = '2027-07-09';

export function fridayInput(secondKhutbah = '14:15', secondIqamah = '14:30'): DayInput {
  return {
    date: FRIDAY,
    zone: UK_ZONE,
    sunrise: { time: '04:50' },
    slots: [
      { kind: 'fajr', seq: 1, adhan: { time: '03:10' }, congregation: { time: '04:00' } },
      { kind: 'dhuhr', seq: 1, notHeld: true },
      {
        kind: 'jumuah',
        seq: 1,
        khutbah: { time: '13:15' },
        congregation: { time: '13:30' },
        venue: 'Main hall',
      },
      {
        kind: 'jumuah',
        seq: 2,
        khutbah: { time: secondKhutbah },
        congregation: { time: secondIqamah },
        venue: 'Main hall',
      },
      { kind: 'asr', seq: 1, adhan: { time: '17:30' }, congregation: { time: '18:30' } },
      { kind: 'maghrib', seq: 1, adhan: { time: '21:30' }, congregation: { time: '21:35' } },
      { kind: 'isha', seq: 1, adhan: { time: '22:45' }, congregation: { time: '23:00' } },
    ],
  };
}

export function ordinaryInput(
  date: string,
  slots: Partial<Record<string, SlotInput>> = {},
): DayInput {
  const base: SlotInput[] = [
    { kind: 'fajr', seq: 1, adhan: { time: '03:12' }, congregation: { time: '04:00' } },
    { kind: 'dhuhr', seq: 1, adhan: { time: '13:12' }, congregation: { time: '13:30' } },
    { kind: 'asr', seq: 1, adhan: { time: '17:30' }, congregation: { time: '18:30' } },
    { kind: 'maghrib', seq: 1, adhan: { time: '21:30' }, congregation: { time: '21:35' } },
    { kind: 'isha', seq: 1, adhan: { time: '22:45' }, congregation: { time: '23:00' } },
  ];
  return {
    date,
    zone: UK_ZONE,
    sunrise: { time: '04:52' },
    slots: base.map((s) => slots[s.kind] ?? s),
  };
}

export function mustResolve(input: DayInput): ResolvedDay {
  const { day, issues } = checkDay(input);
  if (!day) throw new Error(issues.map((i) => i.message).join(' '));
  return day;
}
