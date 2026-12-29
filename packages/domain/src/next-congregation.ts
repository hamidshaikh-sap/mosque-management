import { addDays, localDateAt } from './local-time.js';
import { slotOrder, type ResolvedDay, type ResolvedSlot } from './slots.js';

export interface SlotOnDate extends ResolvedSlot {
  date: string;
}

export interface NextCongregation {
  /** The next approved congregation, or null when none can be shown honestly. */
  next: SlotOnDate | null;
  /** Services due before `next` whose time nobody has confirmed. Show these too. */
  unconfirmedBefore: SlotOnDate[];
  /** Why `next` is null. */
  reason: 'found' | 'today_not_approved' | 'tomorrow_not_approved' | 'nothing_scheduled';
}

/**
 * The first approved congregation at or after `now`. Looks at today, then tomorrow.
 * A gap in the approved data is reported as a gap.
 */
export function nextCongregation(
  days: readonly ResolvedDay[],
  now: number,
  zone: string,
): NextCongregation {
  const today = localDateAt(now, zone);
  const tomorrow = addDays(today, 1);
  const unconfirmed: SlotOnDate[] = [];

  for (const date of [today, tomorrow]) {
    const day = days.find((d) => d.date === date);
    if (!day) {
      return {
        next: null,
        unconfirmedBefore: unconfirmed,
        reason: date === today ? 'today_not_approved' : 'tomorrow_not_approved',
      };
    }
    const slots = [...day.slots].filter((s) => !s.notHeld).sort(byStart);
    const lastStarted = slots.findLastIndex(
      (s) => s.congregation !== null && Date.parse(s.congregation.instant) < now,
    );
    for (const [i, slot] of slots.entries()) {
      if (i <= lastStarted) continue;
      if (slot.congregation) {
        return { next: { ...slot, date }, unconfirmedBefore: unconfirmed, reason: 'found' };
      }
      if (!isOver(slot, slots.slice(i + 1), day, now)) unconfirmed.push({ ...slot, date });
    }
  }
  return { next: null, unconfirmedBefore: unconfirmed, reason: 'nothing_scheduled' };
}

/**
 * A service with no confirmed time is over once the mosque's own times show that its turn has
 * passed: sunrise for Fajr, or the start of a later service. Nothing is worked out.
 */
function isOver(slot: ResolvedSlot, later: ResolvedSlot[], day: ResolvedDay, now: number): boolean {
  const passed = (t: { instant: string } | null) => t !== null && Date.parse(t.instant) <= now;
  if (slot.kind === 'fajr' && passed(day.sunrise)) return true;
  return later.some(
    // Dhuhr and Jumu'ah share one time of day, so one starting says nothing about the other.
    (s) =>
      !(slot.kind === 'dhuhr' && s.kind === 'jumuah') && (passed(s.adhan) || passed(s.khutbah)),
  );
}

/** By time where both are known, otherwise by the usual order of the day. */
function byStart(a: ResolvedSlot, b: ResolvedSlot): number {
  const at = a.congregation ?? a.adhan;
  const bt = b.congregation ?? b.adhan;
  if (at && bt && at.instant !== bt.instant) return at.instant < bt.instant ? -1 : 1;
  return slotOrder(a) - slotOrder(b);
}
