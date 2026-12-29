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
    for (const slot of slots.slice(lastStarted + 1)) {
      if (slot.congregation) {
        return { next: { ...slot, date }, unconfirmedBefore: unconfirmed, reason: 'found' };
      }
      unconfirmed.push({ ...slot, date });
    }
  }
  return { next: null, unconfirmedBefore: unconfirmed, reason: 'nothing_scheduled' };
}

/** By time where both are known, otherwise by the usual order of the day. */
function byStart(a: ResolvedSlot, b: ResolvedSlot): number {
  const at = a.congregation ?? a.adhan;
  const bt = b.congregation ?? b.adhan;
  if (at && bt && at.instant !== bt.instant) return at.instant < bt.instant ? -1 : 1;
  return slotOrder(a) - slotOrder(b);
}
